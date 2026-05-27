export function buildPath(parentPath: string | null, name: string): string {
  if (!parentPath) {
    return `,${name},`;
  }
  return `${parentPath}${name},`;
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildDescendantRegex(path: string): string {
  return `^${escapeRegex(path)}`;
}
