import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import {
  parseMenuTable,
  rowIssues,
  templateFile,
  HEADERS,
} from "../lib/imports";
import { sampleMenu } from "../lib/sample-menu";
describe("表格导入", () => {
  it("UTF-8 BOM、中文、引号内逗号和空价格正确解析", async () => {
    const rows = await parseMenuTable(
      Buffer.from(
        '\ufeff菜名,食堂,窗口,价格,辣度,食材,来源链接,资料日期\r\n"鸡肉,米饭",食堂一,窗口A,,不辣,"鸡肉,米饭",https://example.com,2026-10-23',
      ),
      "csv",
    );
    expect(rows[0].name).toBe("鸡肉,米饭");
    expect(rows[0].price).toBeNull();
    expect(rows[0].ingredients_verified).toBe(false);
    expect(rowIssues(rows)[0]).toEqual([]);
  });
  it("价格错误、空菜名、不合法来源和批内重复按行报错", async () => {
    const rows = await parseMenuTable(
      Buffer.from(
        "菜名,食堂,价格,来源链接\n,食堂,abc,javascript:alert(1)\n面,食堂,12,\n面,食堂,13,",
      ),
      "csv",
    );
    const issues = rowIssues(rows);
    expect(issues[0]).toContain("价格格式有误");
    expect(issues[0]).toContain("菜名格式有误");
    expect(issues[0]).toContain("来源链接格式有误");
    expect(issues[2]).toContain("与本批其他行重复，请删除或修改");
  });
  it("超过50行、缺失必要表头和非UTF8拒绝", async () => {
    await expect(
      parseMenuTable(
        Buffer.from(
          "菜名,食堂,价格\n" + Array(51).fill("菜,食堂,10").join("\n"),
        ),
        "csv",
      ),
    ).rejects.toThrow("50");
    await expect(
      parseMenuTable(Buffer.from("名称,价钱\n饭,10"), "csv"),
    ).rejects.toThrow("菜名");
    await expect(
      parseMenuTable(Buffer.from([0xff, 0xfe, 0xff]), "csv"),
    ).rejects.toThrow("UTF-8");
  });
  it("Excel模板包含冻结表头、辣度选项和填写说明", async () => {
    const bytes = await templateFile("xlsx");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(
      bytes as unknown as Parameters<typeof book.xlsx.load>[0],
    );
    expect(book.worksheets.map((x) => x.name)).toEqual(["菜单", "填写说明"]);
    expect(
      HEADERS.map((_, i) => book.worksheets[0].getCell(1, i + 1).value),
    ).toEqual(HEADERS);
    expect(book.worksheets[0].getCell("E2").dataValidation.type).toBe("list");
  });
  it("XLSX读取第一张表、未知价格保留为空", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("菜单");
    sheet.addRow(HEADERS);
    sheet.addRow([
      "面",
      "一食堂",
      "窗口A",
      null,
      "微辣",
      "小麦",
      "https://example.com",
      "2026-10-23",
    ]);
    const rows = await parseMenuTable(
      Buffer.from(await book.xlsx.writeBuffer()),
      "xlsx",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].price).toBeNull();
    expect(rows[0].spice).toBe("mild");
  });
  it("公式及损坏的XLSX不执行、不导入", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("菜单");
    sheet.addRow(HEADERS);
    sheet.addRow([{ formula: "1+1" }, "食堂", "", 12]);
    await expect(
      parseMenuTable(Buffer.from(await book.xlsx.writeBuffer()), "xlsx"),
    ).rejects.toThrow("公式");
    await expect(
      parseMenuTable(Buffer.from("invalid"), "xlsx"),
    ).rejects.toThrow("格式");
  });
  it("网络样本120样含饮品并保留历史来源，未知食材与辣度不伪造", () => {
    expect(sampleMenu).toHaveLength(120);
    expect(new Set(sampleMenu.map(x=>`${x.canteen}|${x.location}|${x.name}`)).size).toBe(120);
    const drinks=sampleMenu.filter(x=>x.location?.includes("糖水粥铺"));
    expect(drinks).toHaveLength(31);
    expect(drinks.find(x=>x.name==="珍珠奶茶")?.price).toBe(5);
    expect(drinks.find(x=>x.name==="柠檬水（中杯）")?.price).toBe(3.5);
    expect(drinks.every(x=>!x.image_url)).toBe(true);
    expect(sampleMenu[0].id).toBe("sample-001");
    expect(sampleMenu[29].name).toBe("大葱猪肉");
    expect(
      sampleMenu.every(
        (x) =>
          x.dataset === "demo" &&
          x.source_date === "2022-09-21" &&
          x.source_url?.startsWith("https://www.lixin.edu.cn/") &&
          x.spice === null &&
          !x.ingredients_verified,
      ),
    ).toBe(true);
  });
});
