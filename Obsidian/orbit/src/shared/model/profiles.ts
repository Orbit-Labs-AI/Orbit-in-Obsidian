interface Owner { readonly device: string; readonly me: string }
interface Local { readonly $: { readonly made: { readonly device: string | null; readonly by?: { readonly person: string } } } }

export const belongsTo = ({ me, device }: Owner) => (row: Local) =>
  row.$.made.by?.person === me && row.$.made.device === device;
