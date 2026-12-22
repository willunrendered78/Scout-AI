from rest_framework.pagination import PageNumberPagination


class OptionalPageNumberPagination(PageNumberPagination):
    """Backwards-compatible pagination.

    Without ?page= or ?page_size= the view returns the plain JSON list it always
    returned, so the existing React adapters keep working unchanged. With either
    parameter it returns DRF's standard {count, next, previous, results} envelope,
    which liveAdapter.listProspects already understands.
    """

    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 100

    def paginate_queryset(self, queryset, request, view=None):
        params = request.query_params
        if self.page_query_param not in params and self.page_size_query_param not in params:
            return None
        return super().paginate_queryset(queryset, request, view)
