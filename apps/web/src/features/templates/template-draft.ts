import type { Template } from '../../api/templates';

export interface TemplateValues {
  name: string;
  description: string;
  items: { key: string; label: string; instructions: string }[];
  revision: number;
  archivedAt: string | null;
}
export const newTemplateValues = (): TemplateValues => ({
  name: '',
  description: '',
  revision: 0,
  archivedAt: null,
  items: [{ key: crypto.randomUUID(), label: '', instructions: '' }],
});
export const templateValues = (template: Template): TemplateValues => ({
  name: template.name,
  description: template.description ?? '',
  revision: template.revision,
  archivedAt: template.archivedAt,
  items: template.items.map((item) => ({
    key: item.id,
    label: item.label,
    instructions: item.instructions ?? '',
  })),
});
export interface TemplateDraft {
  selected: string | null;
  values: TemplateValues | null;
  search: string;
  appliedSearch: string;
  status: 'active' | 'archived' | 'all';
  offset: number;
  pending: boolean;
  failure: string;
  invalid: string[];
  conflict: boolean;
  confirmArchive: boolean;
  message: string;
}
export const emptyTemplateDraft = (): TemplateDraft => ({
  selected: null,
  values: null,
  search: '',
  appliedSearch: '',
  status: 'active',
  offset: 0,
  pending: false,
  failure: '',
  invalid: [],
  conflict: false,
  confirmArchive: false,
  message: '',
});
export interface TemplateDraftProps {
  draft: TemplateDraft;
  updateDraft: (update: (current: TemplateDraft) => TemplateDraft) => void;
}

// Paths match accessible field errors; uniqueness follows the API's trim/lowercase rule.
export function validateTemplate(values: TemplateValues): string[] {
  const invalid: string[] = [];
  const textInvalid = (text: string, max: number, required = false) =>
    text.includes('\0') ||
    text.trim().length > max ||
    (required && !text.trim());
  if (textInvalid(values.name, 160, true)) invalid.push('name');
  if (textInvalid(values.description, 4000)) invalid.push('description');
  if (!values.items.length || values.items.length > 100) invalid.push('items');
  const counts = new Map<string, number>();
  for (const item of values.items) {
    const label = item.label.trim().toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  values.items.forEach((item, index) => {
    if (
      textInvalid(item.label, 160, true) ||
      counts.get(item.label.trim().toLowerCase())! > 1
    )
      invalid.push(`items.${index}.label`);
    if (textInvalid(item.instructions, 4000))
      invalid.push(`items.${index}.instructions`);
  });
  return invalid;
}
