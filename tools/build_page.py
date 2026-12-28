#!/usr/bin/env python3
"""結果（study.json）から、検証レポートの頁（<作業フォルダ>/page.json）を作る。data/ への書き込みは build_site.py push でする。

  python3 tools/build_page.py <作業フォルダ> [study.json]

study.json を省くと、頁に今入っている結果をそのまま使う（表示だけを直す時）。結果の数値と文は study.json にだけ書き、このリポジトリに平文では残さない。
画像は <作業フォルダ>/images/pdfx/、動画は videos/ と videos.json に置く。
"""
import html
import json
import re
import sys
from pathlib import Path

from PIL import Image

TITLE = "カタログPDFから型番・写真を取り出す 検証レポート"
REPO = "https://github.com/PG-Darksan/pdf-catalog-extract"
GUNPLA = "https://pg-darksan.github.io/gunpla-recognition-report/"
STATES = (("digital", "そのままの<br>PDF"), ("cmap", "文字化けした<br>PDF"), ("scan", "普通の<br>スキャン"), ("rough", "粗い<br>スキャン"))
t = html.escape


def rate(v):
    return None if not v or not v[1] else 100 * v[0] / v[1]


def show(p):
    """100% は全部正解の時だけ。四捨五入で 100 に見せない"""
    return "–" if p is None else "100" if p == 100 else f"{min(p, 99.9):.1f}" if p > 99 else f"{p:.0f}"


def cell(v, big=False):
    p = v if big else rate(v)
    if p is None:
        return '<td class="num px-none">–</td>'
    a = min(0.62, (100 - p) / 100 * 0.9 + (0.05 if p < 100 else 0))
    return f'<td class="num px-c{" px-big" if big else ""}" style="background:rgba(217,119,6,{a:.2f})" title="{'種類毎の正解率の平均' if big else f'{v[0]} / {v[1]}'}">{show(p)}</td>'


def head(first):
    return f'<thead><tr><th>{first}</th><th class="num">図の数</th>' + "".join(f'<th class="num">{n}</th>' for _, n in STATES) + "</tr></thead>"


def mean(kinds, state, key):
    """種類毎の正解率の平均。図の多い種類に引っ張られない様に、図の数では重み付けしない"""
    v = [rate(k["states"][state][key]) for k in kinds]
    v = [x for x in v if x is not None]
    return sum(v) / len(v) if v else None


def matrix(groups, key):
    out = []
    for g in groups:
        n = lambda ks: sum(k["states"]["digital"]["fig"][1] for k in ks)
        out.append(f'<tr class="px-group"><th scope="rowgroup">{t(g["name"])}<span>{t(g["note"])}</span></th><td class="num">{n(g["kinds"])}</td>' + "".join(cell(mean(g["kinds"], s, key), True) for s, _ in STATES) + "</tr>")
        out += [f'<tr><td>{t(k["name"])}</td><td class="num">{n([k])}</td>' + "".join(cell(k["states"][s][key]) for s, _ in STATES) + "</tr>" for k in g["kinds"]]
    return f'<div class="table-wrap"><table class="vlm-table px-table">{head("頁の並べ方")}<tbody>{"".join(out)}</tbody></table></div>'


def example(x):
    rows = "".join(f'<tr><td class="px-thumb"><img data-enc-src="pdfx/{t(r["img"])}" alt="{t(r["id"] or "型番無し")} の切り出し" loading="lazy"></td><td><strong>{t(r["id"] or "（無し）")}</strong></td>'
                   f'<td>{"<br>".join(f"{t(k)}：{t(v)}" for k, v in r["detail"].items()) or "–"}</td><td>{t(r["flag"]) or "–"}</td></tr>' for r in x["rows"])
    return f"""    <div class="px-ex">
      <figure><img data-enc-src="pdfx/{t(x['page'])}" alt="{t(x['title'])}（枠は取り出した図）" loading="lazy"></figure>
      <div>
        <h4>{t(x['title'])}</h4>
        <p>{x['note']}</p>
        <div class="table-wrap"><table class="vlm-table px-rows"><thead><tr><th>図</th><th>型番</th><th>詳細</th><th>要確認</th></tr></thead><tbody>{rows}</tbody></table></div>
      </div>
    </div>
"""


def table(x):
    """1列目と、left に番号の有る列は左寄せ。他は数字の列"""
    side = lambda i: "" if not i else ' class="px-why"' if i in x.get("left", ()) else ' class="num"'
    return ('<div class="table-wrap"><table class="vlm-table"><thead><tr>' + "".join(f"<th{side(i)}>{h}</th>" for i, h in enumerate(x["head"])) + "</tr></thead><tbody>"
            + "".join("<tr>" + "".join(f"<td{side(i)}>{c}</td>" for i, c in enumerate(r)) + "</tr>" for r in x["rows"]) + "</tbody></table></div>")


def block(x):
    """説明・表・箇条書き。fold が有れば、畳んで出す"""
    b = [f'<p class="px-note">{x["lead"]}</p>' if x.get("lead") else "", table(x) if x.get("rows") else "", '<ul class="px-list">' + "".join(f"<li>{v}</li>" for v in x["items"]) + "</ul>" if x.get("items") else "", f'<p class="px-note px-after">{x["after"]}</p>' if x.get("after") else ""]
    b = "\n".join("      " + v for v in b if v)
    return card(x["title"], x["caption"], f'      <details class="px-more"><summary>{x["fold"]}</summary>\n{b}\n      </details>' if x.get("fold") else b)


def card(title, caption, body):
    return f"""    <div class="figure-card">
      <div class="figure-head"><h3 class="figure-title">{title}</h3><span class="figure-caption">{caption}</span></div>
{body}
    </div>
"""


def page(d, video):
    body, nav = [], []

    def add(part, name=None):
        """name を付けた所は、上の目次から飛べる"""
        if name:
            nav.append(name)
            part = part.replace('class="figure-card"', f'class="figure-card" id="s{len(nav)}"', 1)
        body.append(part)

    if video:
        add(card(f'動画：カタログから型番と写真を取り出す流れ（{video["length"]}）', "文字を読む、写真を切り出す、型番を見分ける、組にする、成績",
                 f'      <div data-video="{video["id"]}"></div>\n      <p class="px-note px-after">動画の音声: VOICEVOX:九州そら。写真: dalong.net。例の頁は自作のカタログ（型番と価格は架空）</p>'), "動画")
    for i, x in enumerate(d.get("first", ())):
        add(block(x), {0: "Sonnet との比較", 1: "冊子ごとの内訳", 2: "直した所"}.get(i))
    add(card("処理の流れ", "外部APIは使わない。全部、公開された重みを手元のCPUで動かす", '      <ol class="px-flow">' + "".join(f"<li><strong>{a}</strong><span>{b}</span></li>" for a, b in d["flow"]) + "</ol>"), "処理の流れ")
    more = "".join(f'      <details class="px-more"><summary>{n}</summary>{matrix(d["groups"], k)}</details>\n' for k, n in (("fig", "図の切り出しだけの正解率を見る"), ("det", "詳細（名称・個数・材質・価格など）の正解率を見る")))
    add(card("自作のPDFで、図と型番の両方が正しく取れた割合（%）", "色が濃い程、取りこぼしが多い。無色は全問正解",
             f'      <p class="px-note">{d["matrix_note"]}</p>\n      {matrix(d["groups"], "id")}\n{more}      <p class="px-note">{d["matrix_after"]}</p>'), "自作PDFの成績")
    add(card("取り出した例", "枠が取り出した図。表はそのまま出力される内容", "".join(example(x) for x in d["examples"])), "取り出した例")
    for x in d["tables"]:
        add(block(x))
    add(card("取れない物と、まだ言えない事", "", '      <ul class="px-list">' + "".join(f"<li>{v}</li>" for v in d["limits"]) + "</ul>"), "取れない物")
    add(card("使い方", f'<a href="{REPO}">GitHub に有る道具</a>', f'      <pre class="px-code">{t(d["usage"])}</pre>'), "使い方")
    kpi = "".join(f'<div class="kpi-card"><div class="kpi-label">{k["label"]}</div><div class="kpi-value {k.get("tone", "")}">{k["value"]}</div><div class="kpi-sub">{k["sub"]}</div></div>' for k in d["kpis"])
    return f"""<header class="topbar" id="top">
  <div class="topbar-inner">
    <a class="brand" href="#top"><span class="brand-mark">PDF</span><span>カタログPDFから型番・写真を取り出す</span></a>
    <button type="button" id="lock-btn" title="この端末に覚えたパスワードを消す（ガンプラのレポートも閉じる）">ロック</button>
  </div>
  <nav class="nav" aria-label="目次">{"".join(f'<a href="#s{i}">{n}</a>' for i, n in enumerate(nav, 1))}</nav>
</header>
<main><div class="container">
    <h1>{TITLE}</h1>
    <div class="callout good" style="margin:0 0 16px;">{d["lead"]}</div>
    <div class="kpi-strip">{kpi}</div>
{"".join(body)}</div></main>
<footer><div class="container">
  <p>道具：<a href="{REPO}">GitHub（pdf-catalog-extract）</a>　写真を見分ける方の検証：<a href="{GUNPLA}">ガンプラ画像特定 技術検証レポート</a></p>
  <p>例の頁の写真：<a href="https://www.dalong.net/" target="_blank" rel="noopener">Dalong.net</a></p>
</div></footer>
"""


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    work = Path(sys.argv[1])
    out = work / "page.json"
    study = json.loads((Path(sys.argv[2]) if len(sys.argv) == 3 else out).read_text(encoding="utf-8"))
    study = study if len(sys.argv) == 3 else study["study"]
    videos = json.loads((work / "videos.json").read_text(encoding="utf-8"))
    body = page(study, videos[0] if videos else None)
    lost = [f for f in re.findall(r'data-enc-src="([^"]+)"', body) if not (work / "images" / f).exists()]
    if lost:
        sys.exit(f"画像が有りません：{lost[:3]}。何も変更していません。")
    def hold(m):
        """読み込む前から、画像と同じ縦横比の場所を取っておく（後から頁がずれない様に）"""
        w, h = Image.open(work / "images" / m[1]).size
        return f"""src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}'/%3E" data-enc-src="{m[1]}\""""
    body = re.sub(r'data-enc-src="([^"]+)"', hold, body).replace(' loading="lazy"', "")
    css = (Path(__file__).resolve().parent / "page.css").read_text(encoding="utf-8")
    out.write_text(json.dumps({"title": TITLE, "css": css, "body_html": body, "study": study}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{out} を作りました。")


if __name__ == "__main__":
    main()
