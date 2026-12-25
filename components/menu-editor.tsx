"use client";
import { Trash2 } from "lucide-react";
import { rowIssues, type EditableMenuItem } from "@/lib/import-validation";
import type { MenuInput } from "@/lib/types";
import { categoryLabels,categorySchema } from "@/lib/meal-types";
export default function MenuEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: EditableMenuItem[];
  disabled: boolean;
  onChange: (rows: EditableMenuItem[]) => void;
}) {
  const issues = rowIssues(rows);
  const update = (index: number, patch: Partial<EditableMenuItem>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <fieldset disabled={disabled} className="editor-fieldset">
      <div className="table-scroll">
        <table className="review-table">
          <thead>
            <tr>
              {[
                "行 / 菜名 *",
                "食堂 * / 窗口",
                "价格（元）",
                "辣度",
                "套餐用途",
                "食材标注",
                "来源 / 日期",
                "操作",
              ].map((text) => (
                <th key={text}>{text}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr
                key={index}
                className={issues[index].length ? "invalid-row" : ""}
              >
                <td>
                  <span className="row-number">{index + 2}</span>
                  <input
                    aria-label={`第${index + 1}道菜名`}
                    maxLength={80}
                    value={row.name}
                    onChange={(e) => update(index, { name: e.target.value })}
                  />
                  {issues[index].length > 0 && (
                    <p className="row-errors" role="status">
                      {issues[index].join("；")}
                    </p>
                  )}
                </td>
                <td>
                  <input
                    aria-label={`第${index + 1}道食堂`}
                    maxLength={80}
                    value={row.canteen}
                    onChange={(e) => update(index, { canteen: e.target.value })}
                  />
                  <input
                    aria-label={`第${index + 1}道窗口`}
                    maxLength={120}
                    value={row.location || ""}
                    placeholder="窗口未知"
                    style={{ marginTop: 5 }}
                    onChange={(e) =>
                      update(index, { location: e.target.value || null })
                    }
                  />
                </td>
                <td>
                  <input
                    className="narrow"
                    inputMode="decimal"
                    aria-label={`第${index + 1}道价格`}
                    value={row.price ?? ""}
                    placeholder="未知"
                    onChange={(e) =>
                      update(index, { price: e.target.value || null })
                    }
                  />
                  <small>{row.portion || "单份"}</small>
                </td>
                <td>
                  <select
                    className="narrow"
                    aria-label={`第${index + 1}道辣度`}
                    value={row.spice || ""}
                    onChange={(e) =>
                      update(index, {
                        spice: (e.target.value || null) as MenuInput["spice"],
                      })
                    }
                  >
                    <option value="">未知</option>
                    <option value="none">不辣</option>
                    <option value="mild">微辣</option>
                    <option value="hot">辣味</option>
                    {row.spice &&
                      !["none", "mild", "hot"].includes(row.spice) && (
                        <option value={row.spice}>{row.spice}（请修正）</option>
                      )}
                  </select>
                </td>
                <td>
                  <select aria-label={`第${index+1}道套餐用途`} value={row.category || "unknown"} onChange={e=>update(index,{category:categorySchema.parse(e.target.value),category_verified:false})}>
                    {Object.entries(categoryLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                  </select>
                  <input aria-label={`第${index+1}道细分类`} placeholder="细分类，例如炒饭、奶茶" maxLength={30} value={row.subcategory||""} onChange={e=>update(index,{subcategory:e.target.value||undefined,category_verified:false})}/>
                  <label><input type="checkbox" checked={row.category_verified===true} onChange={e=>update(index,{category_verified:e.target.checked})}/>分类已对照文字资料核实</label>
                  <select aria-label={`第${index+1}道餐型`} value={row.meal_kind||"single"} onChange={e=>update(index,{meal_kind:e.target.value as "single"|"combo",combo_verified:false,combo_parts:undefined})}><option value="single">单份商品</option><option value="combo">现成套餐</option></select>
                  {row.meal_kind==="combo"&&<div className="editor-combo">{(["main","snack","drink","soup","dessert"] as const).map(k=><label key={k}>{categoryLabels[k]}<input aria-label={`第${index+1}道套餐${categoryLabels[k]}数量`} type="number" min={0} max={6} value={row.combo_parts?.[k]||0} onChange={e=>update(index,{combo_parts:{...row.combo_parts,[k]:Number(e.target.value)},combo_verified:false})}/></label>)}<label><input type="checkbox" checked={row.combo_verified===true} onChange={e=>update(index,{combo_verified:e.target.checked})}/>组成及数量已经人工核实</label></div>}
                  <small>只用于组合与喜好，不代表食材、辣度或过敏核实；不清楚时保持未核实。</small>
                </td>
                <td>
                  <input
                    className="ingredient-cell"
                    aria-label={`第${index + 1}道食材`}
                    value={row.ingredients.join("、")}
                    placeholder="用顿号分隔"
                    onChange={(e) =>
                      update(index, {
                        ingredients: e.target.value
                          .split(/[、，,]/)
                          .map((x) => x.trim())
                          .filter(Boolean),
                        ingredients_verified: false,
                      })
                    }
                  />
                  <label className="verified-label">
                    <input
                      type="checkbox"
                      checked={row.ingredients_verified}
                      onChange={(e) =>
                        update(index, {
                          ingredients_verified: e.target.checked,
                        })
                      }
                    />
                    完整食材已核实
                  </label>
                </td>
                <td>
                  <input
                    aria-label={`第${index + 1}道来源`}
                    value={row.source_url || ""}
                    placeholder="https://…（可留空）"
                    onChange={(e) =>
                      update(index, { source_url: e.target.value || null })
                    }
                  />
                  <input
                    aria-label={`第${index + 1}道资料日期`}
                    value={row.source_date || ""}
                    placeholder="YYYY-MM-DD"
                    style={{ marginTop: 5 }}
                    onChange={(e) =>
                      update(index, { source_date: e.target.value || null })
                    }
                  />
                </td>
                <td>
                  <button
                    className="icon-button"
                    aria-label={`删除第${index + 1}道菜`}
                    onClick={() => onChange(rows.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </fieldset>
  );
}
