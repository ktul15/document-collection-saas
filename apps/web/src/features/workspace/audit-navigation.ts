const emptyFilters = () => ({ action: '', entityType: '', from: '', to: '' });
export const emptyAuditNavigation = () => ({
  filters: emptyFilters(),
  applied: emptyFilters(),
  offset: 0,
  invalid: false,
});
export type AuditNavigation = ReturnType<typeof emptyAuditNavigation>;
