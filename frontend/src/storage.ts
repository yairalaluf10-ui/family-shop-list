const NAME_KEY = "shoplist.displayName";
const GROUPS_KEY = "shoplist.groups";

export interface SavedGroup {
  token: string;
  name: string;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode): the app still works, just without memory */
  }
}

export const getDisplayName = () => read(NAME_KEY) ?? "";
export const setDisplayName = (name: string) => write(NAME_KEY, name.trim());

export function getSavedGroups(): SavedGroup[] {
  try {
    const v = JSON.parse(read(GROUPS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x?.token === "string" && typeof x?.name === "string") : [];
  } catch {
    return [];
  }
}
export function saveGroup(g: SavedGroup) {
  write(GROUPS_KEY, JSON.stringify([g, ...getSavedGroups().filter((x) => x.token !== g.token)].slice(0, 20)));
}
export function forgetGroup(token: string) {
  write(GROUPS_KEY, JSON.stringify(getSavedGroups().filter((x) => x.token !== token)));
}
