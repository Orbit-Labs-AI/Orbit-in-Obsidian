interface Owner { readonly device: string; readonly me: string; readonly linked?: string | undefined }
interface Local { readonly $: { readonly made: { readonly device: string | null; readonly by?: { readonly person: string } } } }

export const belongsTo = ({ me, device, linked }: Owner) => (row: Local) =>
  row.$.made.device === device && (row.$.made.by?.person === me || linked !== undefined && row.$.made.by?.person === linked);

export const ownerId = ({ me, linked }: Pick<Owner, "me" | "linked">) => linked ?? me;
