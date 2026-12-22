"""Test runner that keeps every test run hermetic.

Before this runner existed, a developer whose local .env set SURI_DRAFT_PROVIDER=claude
made a real, billed Claude API call from the test suite (and a test failed because
Claude's wording differs from the template). Tests must never depend on secrets or
reach paid services, so for the whole run we:

* force the template draft provider,
* remove the API keys from the process environment (any accidental real call fails
  fast with KeyError, which the views already handle), and
* clear the cache before every test, so throttle counters never leak between tests.

Tests that need a provider patch it explicitly (see prospects/tests.py).
"""
import os
import unittest

from django.core.cache import cache
from django.test.runner import DiscoverRunner

HERMETIC_ENV = {"SURI_DRAFT_PROVIDER": "template"}
REMOVED_ENV = ("ANTHROPIC_API_KEY", "PAGESPEED_API_KEY")


class CacheClearingResult(unittest.TextTestResult):
    def startTest(self, test):
        cache.clear()
        super().startTest(test)


class HermeticTestRunner(DiscoverRunner):
    def get_resultclass(self):
        # DiscoverRunner returns a debug/pdb result class when those flags are used;
        # keep those behaviours and only add cache clearing for the default case.
        return super().get_resultclass() or CacheClearingResult

    def setup_test_environment(self, **kwargs):
        self._saved_env = {name: os.environ.get(name) for name in (*HERMETIC_ENV, *REMOVED_ENV)}
        os.environ.update(HERMETIC_ENV)
        for name in REMOVED_ENV:
            os.environ.pop(name, None)
        super().setup_test_environment(**kwargs)

    def teardown_test_environment(self, **kwargs):
        super().teardown_test_environment(**kwargs)
        for name, value in self._saved_env.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
