interface Owner { readonly device: string; readonly me: string; readonly linked?: string | undefined }
interface Stamp { readonly device: string | null; readonly by?: { readonly person: string } }
interface Local { readonly $: { readonly made: Stamp; readonly last: Stamp } }

export const belongsTo = ({ me, device, linked }: Owner) => {
  const mine = (stamp: Stamp) => stamp.device === device && (stamp.by?.person === me || linked !== undefined && stamp.by?.person === linked);
  return ({ $: { made, last } }: Local) => mine(made) && (last.by ? mine(last) : last.device === device);
};

export const ownerId = ({ me, linked }: Pick<Owner, "me" | "linked">) => linked ?? me;
