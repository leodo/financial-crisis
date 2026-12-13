"""重新拉取 P5 外部快照（BIS / World Bank / HBS）。

用法：python scripts/p5-fetch-external.py
产物落在 data/external/p5/，p5-feasibility.py 只读这些本地文件，不联网。

已知阻塞：IMF 的 L-V 2025 版数据集（wp2694.zip）在本机返回 403/404，
需人工下载后放到 data/external/p5/ 再继续。脚本不尝试绕过访问限制。
"""

from __future__ import annotations

import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "data" / "external" / "p5"

SOURCES = {
    "bis_WS_CREDIT_GAP.csv": "https://stats.bis.org/api/v1/data/BIS,WS_CREDIT_GAP,1.0/all?format=csv",
    "bis_WS_SPP.csv": "https://stats.bis.org/api/v1/data/BIS,WS_SPP,1.0/all?format=csv",
    "bis_WS_DSR.csv": "https://stats.bis.org/api/v1/data/BIS,WS_DSR,1.0/all?format=csv",
    "bis_WS_EER.csv": "https://stats.bis.org/api/v1/data/BIS,WS_EER,1.0/all?format=csv",
    "wb_gfdd_oi19.json": (
        "https://api.worldbank.org/v2/country/all/indicator/GFDD.OI.19"
        "?format=json&per_page=20000&date=1970:2025"
    ),
    "hbs_global_crisis_data.xlsx": (
        "https://www.hbs.edu/behavioral-finance-and-financial-stability"
        "/Documents/ChartData/MapCharts/20160923_global_crisis_data.xlsx"
    ),
}

HEADERS = {"User-Agent": "financial-crisis-research/1.0 (local reproducibility snapshot)"}


def fetch(name: str, url: str) -> bool:
    destination = TARGET / name
    request = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(request, timeout=240) as response:
            payload = response.read()
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"FAIL {name}: {error}")
        return False
    if not payload:
        print(f"FAIL {name}: empty body")
        return False
    destination.write_bytes(payload)
    print(f"OK   {name} {len(payload) / 1e6:.1f}MB")
    return True


def main() -> int:
    TARGET.mkdir(parents=True, exist_ok=True)
    failures = [name for name, url in SOURCES.items() if not fetch(name, url)]
    if failures:
        print(f"\n{len(failures)} 个源失败：{', '.join(failures)}")
        return 1
    print("\n全部拉取完成。下一步：python scripts/p5-feasibility.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
