# 识图找菜 MVP：受控视觉标签 → 确定性粗召回 → 参考照片视觉精排

> 2026-12-25 上线于正式首页 `/`。仅 `live` 校园真实菜单开放；使用当前账号在「我的 API」配置的个人模型，模型必须支持图片输入并返回 JSON。历史示例 `demo` 只有少量通用素材图，不做视觉比对。

## 1. 产品流程

1. 用户在首页「拍张菜品图，找相近的菜」区域选择 / 拖入一张 JPG、PNG 或 WebP（≤8MB）。
2. 后端用 Sharp 做 `rotate`（按 EXIF 校正方向）、缩到长边 ≤1024、透明底铺白、JPEG quality 82；**不保存原图、不写数据库**。EXIF/GPS 等元数据不随规范化后的像素进入模型。
3. **Stage 1：看图提取受控标签**（第一次视觉调用）。只返回枚举值，不返回具体菜名：
   - `isFood`、`isSingleDish`；
   - `category`：main / snack / drink / soup / dessert / unknown；
   - `subcategories`：与真实数据库一致的 23 个细类（米饭餐、炒饭、面粉米线、汉堡、奶茶…）；
   - `ingredients`：鸡肉/猪肉/牛肉/鸡蛋/蔬菜/菌菇/奶制品等 16 类可见主要食材；
   - `cooking`：炒/油炸/烤煎/煮炖汤/蒸/拌凉/卤酱/烘焙/现制饮品；
   - `colors`：红/橙/金黄/棕/奶白/绿/黑/透明/多彩；
   - `confidence`：overall/subcategory/ingredients/cooking 各 0–1；`uncertain` 列出看不准的内容。
   - 明确禁止用照片猜辣度、咸甜、健康或过敏原，也不许直接猜菜名。
4. **确定性粗召回**：`lib/vision-search/retrieval.ts → coarseRecall()` 对 live 带图菜品做加性评分，最多取 **16** 道：
   - 视觉大类匹配 / 不匹配加、减分；
   - 视觉细类与真实 `subcategory` 精确相遇高权重；
   - 可见食材、做法与菜名/子类/已有配料字符串匹配；
   - **不是高置信标签 AND 硬筛**：不确定标签只是加分项，避免一次误识别把真菜清空。
5. **Stage 2：参考照视觉精排**（第二次视觉调用）。把用户图作为 `Q`、粗召回候选参考照按顺序标为 `1..N`，用 Sharp 拼成一张 4 列带编号对照图（不把候选菜名发给模型，减少语义锚定）。模型只允许引用编号，判定：
   - `same_or_very_close`：形态、主食材、做法/外观高度一致；
   - `similar`：主形态/主食材相同，辅料/酱汁/外观有可见差别；
   - `loosely_related` / `not_similar`：不算找到相近。
   - 阈值：`same_or_very_close` 置信度 ≥0.65，`similar` ≥0.55；还必须 `closeEnough=true`。
6. **程序映射真实菜品**：候选编号只能映射到本次粗召回数组里的真实 `MenuItem`；越界、编造编号、重复编号全部丢弃。最多返回 **3** 张卡片。
7. **诚实拒答**：
   - `not_food`：不是菜品/没有可识别主体；
   - `multiple_dishes`：多份菜/多主体 → 提示裁切单份再试；
   - `unclear_image`：太模糊/标签不足；
   - `no_close_match`：候选都只是同类或置信度不够，`matches=[]`，显示模型给出的理由。绝不因为必须有 Top1 就强推。

## 2. 接口

`POST /api/vision/find-dish`，`multipart/form-data`：

- `image`：JPG/PNG/WebP，≤8MB，必填；
- `mode`：只接受 `live`，`demo` 返回 422 明确提示；
- 必须登录 + 已有个人 API；未登录 401，未配置 428；个人 API 需支持图片输入；
- 每用户限流：`vision-dish:<userId>` 6 次（现有 rateLimit 窗口）；单次路由 `maxDuration=180`，每个视觉调用超时 70s；
- 成功 JSON（`VisionSearchResponse`）：

```json
{
  "status": "found",
  "reason": "候选7与用户图的卷饼形态、绿叶菜和金黄色馅料及摆放外观高度一致。",
  "observed": {
    "category": "main",
    "subcategories": ["包点卷饼"],
    "ingredients": ["蔬菜","米面主食"],
    "cooking": [],
    "colors": ["奶白色","绿色","金黄色"],
    "confidence": { "overall": 0.9, "subcategory": 0.97, "ingredients": 0.85, "cooking": 0.3 },
    "uncertain": ["金黄色馅料的具体食材无法确定"]
  },
  "candidateCount": 16,
  "rerankedCount": 16,
  "matches": [
    {
      "dishId": "9d1a…",
      "name": "墨西哥鸡肉卷（不辣）",
      "canteen": "本部北区",
      "location": "食堂1楼 · 卡士多汉堡",
      "priceLabel": "¥7",
      "imageUrl": "/menu-photos/9d1a….jpg",
      "categoryLabel": "主食",
      "subcategory": "包点卷饼",
      "similarity": "same_or_very_close",
      "confidence": 0.99,
      "samePoints": ["卷饼包裹绿叶菜与金黄色馅料","饼皮折叠遮住部分馅料","主体颜色与摆放外观一致"],
      "differences": []
    }
  ],
  "stats": { "stage1Ms": 8493, "recallMs": 160, "stage2Ms": 11537, "totalMs": 20190 }
}
```

未找到时 `status:"not_found"`，带 `code` 与 `reason`、`observed`，`matches:[]`。

涉及文件：

- `lib/vision-search/schema.ts`：受控词表、Stage1/Stage2 Zod schema、响应类型；
- `lib/vision-search/prompts.ts`：受控标签提示与保守视觉复核提示；
- `lib/vision-search/retrieval.ts`：加性粗召回、阈值；
- `lib/vision-search/service.ts`：两次视觉调用编排、接触表拼图、编号映射、诚实拒答；
- `app/api/vision/find-dish/route.ts`：认证、限流、上传格式/大小校验、Sharp 规范化、个人 API 调用；
- `components/dish-image-search.tsx`：首页上传/预览/进行中/标签/结果卡/拒答/错误状态；
- `components/agent-planner.css` 末尾：识图组件样式与响应式。

## 3. 首页 UI

- 位于大输入框下方、文字 Agent 控件上方；是独立的「识图找菜」入口，不干扰文字规划/Agent 工作流。
- 空闲态提示支持格式、建议单主体；选中后显示本地缩略图、文件名、大小；可更换/清除。
- 运行中显示真实等待状态；可停止（前端 AbortController，取消本次请求）。
- 结果先显示「视觉模型初判标签」及各字段置信度/不确定项，再显示粗召回/视觉对照数量与耗时。
- `found`：最多三张卡（名称、食堂、档口、价格、类型、相似度与把握、相似点、可能差异、参考图，可进详情）。
- `not_found`：琥珀色结果头说明原因，不显示任何菜品卡。
- `demo`：入口置灰，提示历史示例只有通用素材图，不做视觉比对。
- 图片发送给用户自己的模型 API；前端与日志明确提示不要上传人脸/付款码等无关内容。

截图：[首页识图成功](vision-search-found.png)、[找不到/不强推](vision-search-notfound.png)、[手机成功态](vision-search-mobile.png)、[首页桌面 idle](home-agent-desktop.png)、[手机全页 idle](home-agent-mobile.png)。

## 4. 数据依据与已知限制

只读核对：

- live 253 道菜中 **246 道有 `image_url`，246 个唯一文件**，位于 `public/menu-photos`，共约 41MB；7 道没有参考图，粗召回不会选它们。
- demo 120 道中仅 52 条带 `image_url`，且只是少量通用种类素材循环（noodles/rice/dumplings 等，`sampleMenu` 120 条仅 3 种唯一 URL），不能代表具体菜品外观。因此第一版仅 live。
- 视觉标签不是人工核实事实，未写入数据库；图片识别只在内存中处理，不落盘、不入库。

**重要数据质量风险**：live 246 张图虽然唯一，但并非每张都是干净的成品菜品图。例如真实 smoke 中「火焰辣子鸡+米饭」的 `image_url` 是一张灶台炒锅火焰的操作照，Stage1 如实返回 `isFood:false`（未见可辨认食物）→ `not_found/not_food`，未进入精排、未强推。上线前应人工清理参考图库（优先成品菜品特写，去掉纯后厨操作、菜单牌、模糊图）。

其它 MVP 边界：

- 一次只处理一份主体菜品/饮品；整桌多菜会拒答并建议裁切；
- 仅外观相近，不证明同款、口味、辣度、配料或过敏安全；
- 复用个人 API，无服务器共享视觉额度；不支持图片输入的模型会返回错误并提示切换视觉模型；
- 没有向量库/图像 embedding；当前 246 张规模用一次视觉标签 + 一次小候选接触表复核即可；
- 规则阈值（0.65/0.55）是保守初始值，尚未用独立真实用户拍照集做校准，不能宣传准确率；
- 尚未做真实多用户评测；用库里原图去查自己只能验证“两阶段链路会走通”，属于自匹配 smoke，不能当作泛化识别率。

## 5. 已做验证

- `tsc --noEmit` 退出 0；Vitest **41 个文件 / 355 项全过**。新增 `tests/vision-search.test.ts` 6 项覆盖：加性粗召回排序与无图排除、接触表 JPEG 尺寸/编号布局、只接受规则阈值内候选并映射真实 dishId、低于阈值/仅 loosely related 诚实拒答、非菜/多主体不调用第二次模型、编造候选编号即使高置信也拒绝。
- 真实模型 `gpt-6-sol`（BotCF Responses，直接从 .env 本地诊断）端到端：
  - 查询「墨西哥鸡肉卷（不辣）」参考图（525px 原图规范化后约32KB）：Stage1 8.5s 返回 main / 包点卷饼 / 蔬菜+米面 / 奶白·绿·金黄，overall 0.90，并明确馅料肉类无法确定；候选粗召回16道、加载16张参考照、拼图约118KB；Stage2 11.5s 选出编号7 `same_or_very_close 0.99`，程序映射回真实菜品「墨西哥鸡肉卷（不辣）」@本部北区食堂1楼卡士多汉堡 ¥7。总20.2s。这是自匹配 smoke，不代表真实拍照泛化准确率。
  - 查询「火焰辣子鸡+米饭」参考图：Stage1 27.6s 如实判定后厨操作画面，`not_found/not_food`，未调用第二阶段，0 卡片。记录 [vision-search-real-example.json](vision-search-real-example.json)（成功样例）。
- 生产构建成功，`/api/vision/find-dish` 为 dynamic Node route；未登录 POST 实测 HTTP 401「请先登录账号」。
- Playwright 真实页面 + mock `/api/vision/find-dish` 返回真实 smoke JSON：登录已配置时上传文件预览、multipart POST、成功态1张卡（名称/店铺/档口/价格/标签/相似点）、清空再查 `not_found` 0卡、切换 demo 入口置灰、手机390px 无横向溢出。UI 的 found/not_found 数据来自真实模型结果 / 降低阈值场景 mock，不等同于重新调用模型。
