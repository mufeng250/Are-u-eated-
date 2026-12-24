import { menuInputSchema, type MenuInput } from "./types";
export type EditableMenuItem = Omit<MenuInput, "price"> & {
  price: number | string | null;
};
export function rowIssues(rows: EditableMenuItem[]): string[][] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const parsed = menuInputSchema.safeParse(row);
    const errors = parsed.success
      ? []
      : parsed.error.issues.map(
          (issue) =>
            `${({ name: "菜名", canteen: "食堂", price: "价格", spice: "辣度", source_url: "来源链接", source_date: "资料日期", ingredients: "食材" } as Record<string, string>)[String(issue.path[0])] || "字段"}格式有误`,
        );
    const key = [row.canteen, row.location || "", row.name]
      .map((x) => x.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, ""))
      .join("|");
    if (seen.has(key)) errors.push("与本批其他行重复，请删除或修改");
    seen.add(key);
    return [...new Set(errors)];
  });
}
