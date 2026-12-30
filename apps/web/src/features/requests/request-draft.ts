import type { Template } from '../../api/templates';
import { creationSchema, type RequestDetail } from '../../api/requests';
export const emptyRequestDraft = () => ({
  creating: false,
  createdId: null as string | null,
  requestedNavigation: null as string | null,
  requestedClientId: null as string | null,
  clientId: '',
  templateId: '',
  preview: null as Template | null,
  title: '',
  periodLabel: '',
  dueDate: '',
  instructions: '',
  attempt: null as { payload: string; key: string; startedAt: number } | null,
  pending: false,
  failure: '',
  invalid: [] as string[],
  message: '',
  conflict: '',
  edit: null as {
    id: string;
    revision: number;
    dueDate: string;
    instructions: string;
  } | null,
  reason: '',
  confirming: false,
});
export type RequestDraft = ReturnType<typeof emptyRequestDraft>;
export interface RequestDraftProps {
  draft: RequestDraft;
  updateDraft: (update: (current: RequestDraft) => RequestDraft) => void;
}
export const editValues = (request: RequestDetail, dueDate: string) => ({
  id: request.id,
  revision: request.revision,
  dueDate,
  instructions: request.instructions ?? '',
});

export function parseCreationDraft(draft: RequestDraft) {
  return creationSchema.safeParse({
    clientId: draft.clientId,
    templateId: draft.templateId,
    expectedTemplateRevision: draft.preview?.revision,
    title: draft.title,
    periodLabel: draft.periodLabel,
    dueDate: draft.dueDate,
    instructions: draft.instructions,
  });
}
export interface ClientRequestNavigation {
  pending: boolean;
  view: (clientId: string) => void;
}
