export interface Item {
  id: string;
  name: string;
  quantity: number | null;
  category: string;
  purchased: boolean;
  /** Present for active items only (spec: who added it). */
  addedBy?: string;
}

export interface PredefinedCategory {
  key: string;
  he: string;
  en: string;
}

export interface Snapshot {
  group: { name: string };
  isCreator: boolean;
  categories: { predefined: PredefinedCategory[]; custom: string[] };
  items: Item[];
}

export type AddResult =
  | { result: "created"; item: Item }
  | { result: "already_exists"; itemId: string }
  | { result: "quantity_updated"; item: Item }
  | { result: "already_purchased"; itemId: string; offerRestore: true }
  | { result: "gone"; itemId: string };
