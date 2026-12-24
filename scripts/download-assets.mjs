import fs from "node:fs/promises";
const assets = [
  [
    "rice",
    "343871",
    "Jay Abrantes",
    "https://www.pexels.com/photo/selective-focus-photography-of-fried-rice-in-bowl-343871/",
  ],
  [
    "noodles",
    "4223927",
    "alleksana",
    "https://www.pexels.com/photo/top-view-of-noodles-in-a-bowl-4223927/",
  ],
  [
    "dumplings",
    "6440086",
    "Mackenzie Ryder",
    "https://www.pexels.com/photo/plate-with-dumplings-6440086/",
  ],
];
await fs.mkdir("public/demo-food", { recursive: true });
const results = await Promise.allSettled(
  assets.map(async ([name, id, author, source]) => {
    const url = `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&dpr=1&h=750&w=1260`;
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("image/")
    )
      throw new Error(`${name}: download failed`);
    await fs.writeFile(
      `public/demo-food/${name}.jpg`,
      Buffer.from(await response.arrayBuffer()),
    );
    console.log(`${name}: downloaded`);
    return {
      name,
      author,
      source,
      license: "https://www.pexels.com/license/",
      downloaded: "2026-10-23",
      note: "菜品类别示意图，非食堂窗口实拍",
    };
  }),
);
await fs.writeFile(
  "public/demo-food/credits.json",
  JSON.stringify(
    results.flatMap((x) => (x.status === "fulfilled" ? [x.value] : [])),
    null,
    2,
  ),
);
if (results.some((x) => x.status === "rejected")) {
  console.log(
    "Some assets unavailable; UI retains placeholders for failed images.",
  );
  process.exitCode = 1;
}
