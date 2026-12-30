import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { pageSchema } from '../../api/clients';
import { requestApi } from '../../api/requests';
import { failureMessage } from '../../api/session';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';

const choiceSchema = z.object({
  id: z.uuid(),
  businessName: z.string().optional(),
  name: z.string().optional(),
});
export function ActivePicker({
  root,
  kind,
  value,
  change,
}: {
  root: string;
  kind: 'clients' | 'templates';
  value: string;
  change: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [offset, setOffset] = useState(0);
  const list = useQuery({
    queryKey: ['request-choices', root, kind, applied, offset],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(choiceSchema).parse(
        await requestApi(
          `${root}/${kind}?${new URLSearchParams({ status: 'active', search: applied, limit: '20', offset: String(offset) })}`,
          undefined,
          signal,
        ),
      ),
  });
  return (
    <fieldset>
      <legend>Active {kind}</legend>
      <FormField
        label={`Find active ${kind}`}
        value={search}
        maxLength={160}
        onChange={(e) => setSearch(e.target.value)}
      />
      <Button
        type="button"
        onClick={() => {
          setApplied(search.trim());
          setOffset(0);
        }}
      >
        Find {kind}
      </Button>
      {list.isFetching ? (
        <p role="status">Loading active {kind}…</p>
      ) : list.isError ? (
        <>
          <p role="alert">{failureMessage(list.error)}</p>
          <Button type="button" onClick={() => void list.refetch()}>
            Retry {kind}
          </Button>
        </>
      ) : (
        list.data && (
          <>
            {!list.data.items.length && <p>No active {kind} match.</p>}
            <label>
              Choose {kind === 'clients' ? 'client' : 'template'}
              <select value={value} onChange={(e) => change(e.target.value)}>
                <option value="">Select…</option>
                {value &&
                  !list.data.items.some((item) => item.id === value) && (
                    <option value={value}>
                      Selected {kind === 'clients' ? 'client' : 'template'}{' '}
                      (outside this page)
                    </option>
                  )}
                {list.data.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.businessName ?? item.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              disabled={!offset}
              onClick={() => setOffset(offset - 20)}
            >
              Previous {kind}
            </Button>
            <span>
              {list.data.total} matching {kind}
            </span>
            <Button
              type="button"
              disabled={offset + 20 >= list.data.total}
              onClick={() => setOffset(offset + 20)}
            >
              Next {kind}
            </Button>
          </>
        )
      )}
    </fieldset>
  );
}
