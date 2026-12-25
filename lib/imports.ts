import { categoryLabels,categorySchema } from "./meal-types";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { type MenuInput } from "./types";
import { type EditableMenuItem } from "./import-validation";
export { rowIssues } from "./import-validation";
import { AppError } from "./errors";
export const HEADERS = [
  "菜名",
  "食堂",
  "窗口",
  "价格",
  "辣度",
  "食材",
  "来源链接",
  "资料日期",
  "套餐用途",
  "细分类",
  "餐型",
  "主食份数",
  "小吃份数",
  "饮品份数",
  "汤份数",
  "甜品份数",
];
function valueText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("formula" in value || "sharedFormula" in value)
      throw new AppError(400, "菜单表格不能包含公式，请粘贴为值后重新导入。");
    if ("text" in value) return String((value as { text: unknown }).text);
    if ("richText" in value)
      return ((value as { richText: { text: string }[] }).richText || [])
        .map((x) => x.text)
        .join("");
    throw new AppError(400, "表格包含无法识别的单元格，请使用下载的模板。");
  }
  return String(value).trim();
}
function validateZipBudget(bytes: Buffer) {
  const footer = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (footer < 0 || footer + 22 > bytes.length)
    throw new AppError(400, "XLSX 压缩包格式无效。");
  const count = bytes.readUInt16LE(footer + 10);
  let offset = bytes.readUInt32LE(footer + 16),
    total = 0;
  if (count > 200 || bytes.readUInt16LE(footer + 4) !== 0)
    throw new AppError(400, "XLSX 结构过大或不受支持。");
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== 0x02014b50)
      throw new AppError(400, "XLSX 文件索引损坏。");
    const size = bytes.readUInt32LE(offset + 24);
    total += size;
    if (
      size > 16 * 1024 * 1024 ||
      total > 24 * 1024 * 1024 ||
      bytes.readUInt16LE(offset + 8) & 1
    )
      throw new AppError(400, "XLSX 解压内容过大或已加密，请简化表格后导入。");
    offset +=
      46 +
      bytes.readUInt16LE(offset + 28) +
      bytes.readUInt16LE(offset + 30) +
      bytes.readUInt16LE(offset + 32);
  }
}
export async function parseMenuTable(
  bytes: Buffer,
  extension: string,
): Promise<EditableMenuItem[]> {
  if (bytes.length > 4 * 1024 * 1024)
    throw new AppError(413, "表格请小于 4MB。");
  let matrix: unknown[][];
  if (extension === "csv") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new AppError(400, "CSV 请保存为 UTF-8 编码。");
    }
    try {
      matrix = parse(text, {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        max_record_size: 20000,
        to: 52,
      });
    } catch {
      throw new AppError(400, "CSV 格式不正确，请使用模板并检查引号和分隔符。");
    }
  } else if (extension === "xlsx") {
    validateZipBudget(bytes);
    try {
      // Zip sizes are checked before materialization; workbooks have a strict 24MB expanded budget.
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(
        bytes as unknown as Parameters<typeof book.xlsx.load>[0],
      );
      const sheet = book.worksheets[0];
      matrix = [];
      if (sheet) {
        if (sheet.rowCount > 51)
          throw new AppError(400, "每批最多 50 行菜品，请拆分后导入。");
        for (let index = 1; index <= sheet.rowCount; index++) {
          const row = sheet.getRow(index);
          if (row.cellCount > 20)
            throw new AppError(400, "菜单表格最多允许20列。");
          matrix.push(
            Array.from(
              { length: row.cellCount },
              (_, i) => row.getCell(i + 1).value,
            ),
          );
        }
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(400, "XLSX 无法读取，不支持加密文件。请使用模板。");
    }
  } else throw new AppError(400, "只支持 .xlsx 或 UTF-8 .csv 文件。");
  if (!matrix.length) throw new AppError(400, "表格为空。");
  const header = matrix[0].map(valueText);
  if (header.length > 20) throw new AppError(400, "菜单表格最多允许20列。");
  for (const required of ["菜名", "食堂", "价格"])
    if (!header.includes(required))
      throw new AppError(400, `缺少“${required}”列，请使用模板。`);
  const data = matrix
    .slice(1)
    .filter((row) => row.some((value) => valueText(value) !== ""));
  if (!data.length || data.length > 50)
    throw new AppError(400, "每批需包含 1～50 行菜品。");
  return data.map((row) => {
    const read = (label: string) => valueText(row[header.indexOf(label)]);
    const spice = read("辣度");
    return {
      name: read("菜名"),
      subcategory:read("细分类")||undefined,
      category_verified:false,combo_verified:false,
      meal_kind:read("餐型")==="现成套餐"||read("餐型")==="combo"?"combo":"single",
      combo_parts:{main:Number(read("主食份数")||0),snack:Number(read("小吃份数")||0),drink:Number(read("饮品份数")||0),soup:Number(read("汤份数")||0),dessert:Number(read("甜品份数")||0)},
      category: (Object.entries(categoryLabels).find(([,label])=>label===read("套餐用途"))?.[0] || read("套餐用途") || "unknown") as MenuInput["category"],
      canteen: read("食堂"),
      location: read("窗口") || null,
      price: read("价格") || null,
      spice:
        (
          { 不辣: "none", 微辣: "mild", 辣味: "hot", 辣: "hot" } as Record<
            string,
            MenuInput["spice"]
          >
        )[spice] || (spice ? (spice as MenuInput["spice"]) : null),
      ingredients: read("食材")
        .split(/[、，,]/)
        .map((x) => x.trim())
        .filter(Boolean),
      ingredients_verified: false,
      source_url: read("来源链接") || null,
      source_date: read("资料日期") || null,
    };
  });
}
const csvSafe = (text: unknown) => {
  const value = String(text ?? "");
  return (
    '"' +
    (/^[=+\-@\t\r]/.test(value) ? "'" + value : value).replace(/"/g, '""') +
    '"'
  );
};
export async function templateFile(format: "csv" | "xlsx") {
  if (format === "csv")
    return Buffer.from(
      "\ufeff" + HEADERS.map(csvSafe).join(",") + "\r\n",
      "utf8",
    );
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "日常食事";
  const sheet = workbook.addWorksheet("菜单", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.addRow(HEADERS);
  sheet.columns.forEach((column, index) => {
    column.width = [23, 28, 26, 13, 14, 30, 55, 18, 20,18,18,14,14,14,14,14][index]||18;
  });
  const header = sheet.getRow(1);
  header.height = 28;
  header.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFD43830" },
    };
    cell.font = { color: { argb: "FFFFFFFF" }, bold: true, size: 12 };
    cell.alignment = { vertical: "middle" };
  });
  for (let index = 2; index <= 51; index++) {
    sheet.getCell(`D${index}`).numFmt = "0.00";
    sheet.getCell(`E${index}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"不辣,微辣,辣味"'],
    };
    sheet.getCell(`I${index}`).dataValidation={type:"list",allowBlank:true,formulae:['"待分类,主食,配菜／小吃,饮品,汤,甜品"']};
    sheet.getRow(index).height = 24;
  }
  const instructions = workbook.addWorksheet("填写说明");
  instructions.columns = [{ width: 105 }];
  [
    "菜单导入模板",
    "请在“菜单”工作表第2行起填写，每批最多50道菜。",
    "菜名、食堂为必填；未知价格、窗口、辣度、食材可以留空。",
    "价格为单份人民币数字，不加“元”；资料日期使用 YYYY-MM-DD 文本。",
    "食材用顿号分隔。所有食材核实标记默认关闭，需在维护页人工确认。",
    "套餐用途和细分类可选；餐型填写单份商品或现成套餐。后五列填写各用途份数。",
    "分类及套餐组成核实标记默认关闭，必须在维护页对照资料勾选；待确认的现成套餐不参与组成搭配。",
    "用途和分类不代表食材或过敏信息已核实。",
    "不要插入公式、图片或合并单元格；只读取第一个工作表。",
    "上传后先预览校对，再确认保存。重复项默认跳过，可明确选择更新。",
    "原始表格保存在私有存储中。请不要包含个人信息。",
  ].forEach((text) => instructions.addRow([text]));
  instructions.getRow(1).font = {
    bold: true,
    size: 15,
    color: { argb: "FFD43830" },
  };
  instructions.eachRow((row) => {
    row.height = 30;
    row.alignment = { wrapText: true, vertical: "middle" };
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
