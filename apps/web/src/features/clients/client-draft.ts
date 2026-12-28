// Drafts, pending state and fixed feedback survive validation; query data does not.
export interface ClientDraft {
  selected: string | null;
  values: Record<string, string> | null;
  email: string;
  pending: boolean;
  formFailure: string;
  formInvalid: string[];
  contactFailure: string;
  contactMessage: string;
  emailError: string;
}
export const emptyClientDraft = (): ClientDraft => ({
  selected: null,
  values: null,
  email: '',
  pending: false,
  formFailure: '',
  formInvalid: [],
  contactFailure: '',
  contactMessage: '',
  emailError: '',
});
export interface ClientDraftProps {
  draft: ClientDraft;
  updateDraft: (update: (current: ClientDraft) => ClientDraft) => void;
}
