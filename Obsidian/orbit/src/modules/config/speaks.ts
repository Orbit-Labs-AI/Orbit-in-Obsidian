export const speaksOf = ({ of }: { readonly of?: readonly string[] }, id: string): boolean => !of || of.some(one => one.endsWith(".") || one.endsWith("-") ? id.startsWith(one) : id === one);
