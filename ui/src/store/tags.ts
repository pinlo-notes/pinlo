import { create } from "zustand";

import { platform } from "../platform";
import type { Tag, TagId } from "../types";

interface TagsState {
  tags: Tag[];
  loading: boolean;
  error: string | null;

  load: () => Promise<void>;
  /**
   * Writes a tag — its name, colour and attachment — and
   * returns what the store saved, or `null` when the write failed (the
   * error is in `error`).
   */
  upsertTag: (tag: Tag) => Promise<Tag | null>;
  deleteTag: (id: TagId) => Promise<void>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useTags = create<TagsState>((set) => {
  async function refresh(): Promise<void> {
    const host = await platform();
    set({ tags: await host.listTags() });
  }

  return {
    tags: [],
    loading: false,
    error: null,

    load: async () => {
      set({ loading: true, error: null });
      try {
        await refresh();
        set({ loading: false });
      } catch (error) {
        set({ error: describe(error), loading: false });
      }
    },

    upsertTag: async (tag) => {
      try {
        const saved = await (await platform()).upsertTag(tag);
        await refresh();
        set({ error: null });
        return saved;
      } catch (error) {
        set({ error: describe(error) });
        return null;
      }
    },

    deleteTag: async (id) => {
      try {
        await (await platform()).deleteTag(id);
        await refresh();
        set({ error: null });
      } catch (error) {
        set({ error: describe(error) });
      }
    },
  };
});
