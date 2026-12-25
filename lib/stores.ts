import { createHash } from "node:crypto";
import { getMenu, dbConfigured } from "./db";
import { sampleMenu } from "./sample-menu";
import type { MenuItem } from "./types";
import type { Mode, Shop } from "./commerce-types";
const normalized = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
export function storeId(item: Pick<MenuItem, "canteen" | "location">, mode: Mode) {
    return createHash("sha256").update(JSON.stringify([mode, normalized(item.canteen), normalized(item.location || "")])).digest("hex");
}
export function groupStores(items: MenuItem[], mode: Mode): Shop[] {
    const stores = new Map<string, Shop>();
    for (const item of items) {
        // 功能性选项（加饭/加粉…）照常出现在店家菜单里，顾客点单时能选；
        // 它们不进推荐候选，这一点由 filterMenu 负责。
        const id = storeId(item, mode);
        if (!stores.has(id))
            stores.set(id, { id, mode, name: item.location?.split(/[·｜|]/).at(-1)?.trim() || "窗口待补充", canteen: item.canteen, location: item.location || null, items: [] });
        stores.get(id)!.items.push(item);
    }
    return [...stores.values()].sort((a, b) => a.canteen.localeCompare(b.canteen, "zh-CN") || a.name.localeCompare(b.name, "zh-CN"));
}
export async function getStores(mode: Mode) {
    const items = dbConfigured() ? await getMenu(mode) : mode === "demo" ? sampleMenu : [];
    return groupStores(items, mode);
}
