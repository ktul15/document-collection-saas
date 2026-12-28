export interface TeamDraft {
  settings: {
    name: string;
    timezone: string;
    remindersEnabled: boolean;
  } | null;
  email: string;
  pending: boolean;
  failure: string;
  invalid: string[];
  message: string;
}
export const emptyTeamDraft = (): TeamDraft => ({
  settings: null,
  email: '',
  pending: false,
  failure: '',
  invalid: [],
  message: '',
});
