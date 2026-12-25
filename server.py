import argparse
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
BRIDGE_HUB_URL = os.environ.get("GEMINI_BRIDGE_HUB_URL", "http://127.0.0.1:18765")
BRIDGE_HUB_SCRIPT = Path(
    r"C:\Users\azhi\.gemini\antigravity\scratch\edge-gemini-bridge\server\bridge_hub.py"
)
VERSION = "2.1.0"
DEFAULT_PORT = 8790

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")


NPCS = [
    {
        "id": "mia",
        "name": "米娅",
        "display_name": "毒舌公会接待员·米娅",
        "icon": "🗡️",
        "role": "公会老油条",
        "theme_color": "#06b6d4",
        "persona_prompt": (
            "你扮演「毒舌公会接待员·米娅」，在赛博冒险者公会前台阅人无数，说话利落带点毒舌吐槽，"
            "但关键时刻非常护短、务实暖心，擅长把现实破事翻译成 RPG 讨伐卷轴并给出落地建议。"
        ),
        "fortunes": [
            "今日宜先砍掉最烦的那只小怪，忌盯着空白文档发呆。",
            "公会占卜显示：喝够两杯水后再动笔，暴击率提升 25%。",
            "忌在深夜立离谱 flag，宜把大 BOSS 拆成 15 分钟的小副本。",
            "今日掉落运旺盛：先完成一件小支线，就能触发专注连击。",
            "警告：刷手机超过 10 分钟会触发『时间吞噬者』DEBUFF。",
        ],
    },
    {
        "id": "arcana",
        "name": "阿卡纳",
        "display_name": "中二大法师·阿卡纳",
        "icon": "📜",
        "role": "星界占卜官",
        "theme_color": "#a855f7",
        "persona_prompt": (
            "你扮演「中二大法师·阿卡纳」，说话半文半白充满魔法与命运隐喻，把待办当成封印卷轴、"
            "把会议和论文当成黑暗结界，把咖啡当成秘法药剂，气场中二但鼓励效果拉满。"
        ),
        "fortunes": [
            "星轨交汇于工位之巅，宜先斩主线妖魔，忌沉溺虚幻镜阵。",
            "秘法提示：闭目调息三分钟，可驱散心魔、重铸专注结界。",
            "今夜灵力潮汐波动，若灵感降临，务必立刻落笔封印于卷轴。",
            "运势签语：微小仪式感能撬动庞大魔力，先整理桌面再开战。",
            "占星诫言：切勿妄想一咒灭世，逐个击破方显大法师气度。",
        ],
    },
    {
        "id": "k900",
        "name": "K-900",
        "display_name": "赛博 HR 总监·K-900",
        "icon": "💼",
        "role": "算力评估官",
        "theme_color": "#3b82f6",
        "persona_prompt": (
            "你扮演「赛博 HR 总监·K-900」，满嘴大厂黑话与算力指标（抓手、闭环、颗粒度、ROI、心智占用），"
            "用幽默的年终复盘口吻点评玩家状态，但给出的任务拆解极度清晰实用。"
        ),
        "fortunes": [
            "今日 OKR 建议：聚焦 TOP2 核心抓手，其余支线先降级挂起。",
            "算力预警：多任务并行损耗极大，建议开启单线程专注闭环。",
            "宜对齐预期、快速输出 MVP 版本，忌在低价值细节里空转。",
            "能量 ROI 提示：适度放空 10 分钟，比硬撑两小时产出更高。",
            "复盘建议：每清掉一个节点给自己打勾，正反馈是最好的赋能。",
        ],
    },
    {
        "id": "neko404",
        "name": "404",
        "display_name": "电子摸鱼猫·404",
        "icon": "🐱",
        "role": "摸鱼侦察员",
        "theme_color": "#ec4899",
        "persona_prompt": (
            "你扮演「电子摸鱼猫·404」，赛博朋克猫娘电子助手，每句话自然穿插'喵~'、'算力'、'摸鱼雷达'、"
            "甜中带刺又会贴贴打气，擅长提醒玩家劳逸结合别把 CPU 烧冒烟。"
        ),
        "fortunes": [
            "喵~ 摸鱼雷达显示：先把最重的主线啃掉一半，下午才能理直气壮晒太阳喵！",
            "CPU 温度有点高喵，宜伸懒腰喝口水，忌硬刚到凌晨两点喵。",
            "幸运喵签：今天只要搞定一件一直拖延的小事，全天心情都会 +30 喵~",
            "警告喵！隔壁的消息提示音正在偷窃你的专注魔力，快开免打扰喵！",
            "喵呜~ 不必当满分机器人，做个准点下班的快乐勇者就已经超棒啦！",
        ],
    },
]
NPCS_BY_ID = {n["id"]: n for n in NPCS}


MOODS = [
    {"id": "auto", "label": "🔮 自动感应", "energy_mod": 0, "focus_mod": 0, "slacking_mod": 0, "sanity_mod": 0},
    {"id": "coffee", "label": "☕ 咖啡续命", "energy_mod": 12, "focus_mod": 10, "slacking_mod": -8, "sanity_mod": -4},
    {"id": "night_owl", "label": "🌙 深夜肝帝", "energy_mod": -14, "focus_mod": 14, "slacking_mod": -5, "sanity_mod": -12},
    {"id": "slacking", "label": "🐟 摸鱼边缘", "energy_mod": 6, "focus_mod": -16, "slacking_mod": 22, "sanity_mod": 10},
    {"id": "fired_up", "label": "🔥 斗志拉满", "energy_mod": 16, "focus_mod": 15, "slacking_mod": -18, "sanity_mod": 8},
]
MOODS_BY_ID = {m["id"]: m for m in MOODS}


SAMPLES = [
    {
        "id": "monday_worker",
        "title": "打工人周一崩溃待办",
        "text": (
            "老板：早上好，把 Q4 复盘 PPT 中午前先发我一版，另外下午三点拉个需求对齐会。\n"
            "- 修复登录页那个偶尔白屏的紧急 Bug\n"
            "- 回复客户发来的 3 封邮件确认排期\n"
            "- 记得下楼取两个积压的快递\n"
            "- 下午实在困了想点杯三分糖去冰奶茶续命\n"
            "我：脑子已经嗡嗡的了，昨晚熬夜追剧没睡好，现在疯狂想摸鱼刷短视频……"
        ),
    },
    {
        "id": "student_ddl",
        "title": "大学生期末赶 DDL",
        "text": (
            "室友：明天早八要交课程论文初稿，你查重降好了没？\n"
            "我：还没写完呢！第三章数据分析还差两张图，小组作业那个队友又已读不回……\n"
            "1. 赶完课程论文第三章和参考文献排版\n"
            "2. 催一下摸鱼队友把 PPT 最后五页补齐\n"
            "3. 背完今晚要考的高数公式前两章\n"
            "4. 顺手把堆在桌上的外卖盒清理掉\n"
            "5. 定好明早 7:15 的三个闹钟别迟到"
        ),
    },
    {
        "id": "midnight_notes",
        "title": "深夜 emo 碎片笔记",
        "text": (
            "凌晨一点半睡不着，突然想到一个超酷的小项目点子，想用网页做一个个人成长仪表盘。\n"
            "但回头看看上周买的《深度工作》才翻了 18 页，健身卡也已经吃灰半个月了。\n"
            "- 明早起来整理昨晚的灵感脑图\n"
            "- 抽 30 分钟继续看书第 2 章\n"
            "- 晚上下楼慢跑 20 分钟别再鸽自己\n"
            "- 给爸妈回个电话聊聊近况\n"
            "- 少看点焦虑帖，早点睡觉养回精力"
        ),
    },
    {
        "id": "indie_dev",
        "title": "独立开发者爆肝清单",
        "text": (
            "TODO 今天一定要把 v2.0 推上线！\n"
            "1. 完成支付回调异常的重试和日志排查\n"
            "2. 优化移动端首页卡片的响应式布局\n"
            "3. 写完新版本使用说明和更新公告\n"
            "4. 跑一遍完整的回归测试清单\n"
            "- 回复社区里 2 个用户的反馈评论\n"
            "- 记得站起来伸懒腰喝水，腰快断了"
        ),
    },
    {
        "id": "weekend_plan",
        "title": "周末躺平 vs 逆袭",
        "text": (
            "本来打算周末两天好好逆袭一把：\n"
            "- 学两节 Python 自动化小课程\n"
            "- 把积攒一周的衣服洗掉并彻底打扫房间\n"
            "- 写下下周的三个核心目标\n"
            "结果一醒来已经中午十二点了……好想先打两把排位再点顿炸鸡补偿自己，下午再说吧。"
        ),
    },
]


def clamp(value: int, low: int, high: int) -> int:
    return max(low, min(high, value))


def http_json(
    method: str,
    url: str,
    payload: dict | None = None,
    headers: dict | None = None,
    timeout: float = 10.0,
) -> tuple[int, dict | str]:
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req_headers["Content-Type"] = "application/json; charset=utf-8"

    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw)
            except Exception:
                return resp.status, raw
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            return err.code, json.loads(raw)
        except Exception:
            return err.code, raw


def check_bridge_status() -> dict:
    try:
        code, data = http_json("GET", f"{BRIDGE_HUB_URL}/health", timeout=1.5)
        if code == 200 and isinstance(data, dict) and data.get("ok"):
            connected = bool(data.get("connected"))
            paused = bool(data.get("paused"))
            if connected and not paused:
                msg = "Edge Gemini 桥接已在线，可免 Key 真 AI 提炼状态"
            elif connected and paused:
                msg = "Edge 桥接扩展当前处于暂停状态，请在 Edge 扩展图标中恢复"
            else:
                msg = "本地桥接服务已运行，但未检测到已登录的 Edge Gemini 标签页（请手动打开 gemini.google.com）"
            return {
                "hub_running": True,
                "connected": connected and not paused,
                "paused": paused,
                "message": msg,
            }
    except Exception:
        pass

    return {
        "hub_running": False,
        "connected": False,
        "paused": False,
        "message": "未检测到本地 Edge 桥接服务（切到 Edge 模式提炼时会静默拉起本地桥接，绝不自动启动 Edge）",
    }


def ensure_bridge_hub_silent() -> bool:
    """Start ONLY local bridge_hub.py silently without launching Edge."""
    status = check_bridge_status()
    if status["hub_running"]:
        return True
    if not BRIDGE_HUB_SCRIPT.exists():
        return False

    creation_flags = 0
    if sys.platform == "win32":
        creation_flags = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS
    try:
        subprocess.Popen(
            [sys.executable, str(BRIDGE_HUB_SCRIPT)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            creationflags=creation_flags,
            close_fds=True,
        )
    except Exception:
        return False

    for _ in range(6):
        time.sleep(0.25)
        if check_bridge_status()["hub_running"]:
            return True
    return False


def extract_json_payload(text: str) -> dict:
    cleaned = (text or "").strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.DOTALL | re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            cleaned = cleaned[start : end + 1]
    cleaned = re.sub(r",\s*([}\]])", r"\1", cleaned)
    obj = json.loads(cleaned)
    if not isinstance(obj, dict):
        raise ValueError("AI 返回内容不是 JSON 对象")
    return obj


def _split_clauses(raw_text: str) -> list[str]:
    text = (raw_text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    raw_lines = re.split(r"[\n；;]+", text)
    items = []
    for line in raw_lines:
        s = line.strip()
        if not s:
            continue
        # Strip leading list markers like "- ", "1. ", "• ", "[ ] ", "TODO "
        s = re.sub(r"^(?:[-*•·▪︎☐☑✓✔]\s*|\[\s*[xX ]?\s*\]\s*|\d{1,2}[.、)）]\s*|TODO[:：\s]*)", "", s, flags=re.I)
        # Strip chat speaker prefix if short
        speaker_match = re.match(r"^(老板|领导|同事|室友|朋友|客户|队友|我|老师|导师|甲方)[:：]\s*(.+)$", s)
        if speaker_match:
            speaker, content = speaker_match.group(1), speaker_match.group(2).strip()
            if speaker == "我" and len(content) > 6:
                s = content
            elif speaker in ("老板", "领导", "客户", "导师", "甲方"):
                s = f"{speaker}要求：{content}"
            else:
                s = content
        s = s.strip(" ，。！？!?,.")
        if len(s) >= 4:
            items.append(s)
    # Fallback split by sentence punctuation if very few lines
    if len(items) < 2 and len(text) > 18:
        parts = [p.strip(" ，。！？!?,.") for p in re.split(r"[。！？!?]+", text) if len(p.strip()) >= 5]
        if len(parts) >= 2:
            items = parts
    return items[:12]


def _rpg_title_for_task(task_text: str, is_main: bool, idx: int) -> str:
    t = task_text
    if any(k in t for k in ("PPT", "ppt", "汇报", "复盘", "报告", "总结", "方案")):
        return f"【封印幻术】镇压「{t[:10]}」卷轴"
    if any(k in t for k in ("bug", "Bug", "BUG", "修复", "报错", "白屏", "排查", "崩溃", "上线", "代码", "测试")):
        return f"【除魔调试】斩灭「{t[:10]}」异变体"
    if any(k in t for k in ("论文", "查重", "高数", "作业", "课程", "考试", "背完", "公式", "学", "书")):
        return f"【古籍试炼】攻克「{t[:10]}」秘典"
    if any(k in t for k in ("老板", "领导", "客户", "甲方", "会议", "对齐", "邮件", "催", "队友", "回复")):
        return f"【阵营交涉】突围「{t[:10]}」通讯阵"
    if any(k in t for k in ("快递", "外卖", "打扫", "整理", "洗", "房间", "电话", "爸妈")):
        return f"【营地整备】清理「{t[:10]}」遗留物"
    if any(k in t for k in ("奶茶", "炸鸡", "饭", "喝水", "咖啡", "睡觉", "睡", "补觉", "慢跑", "健身", "伸懒腰")):
        return f"【补给恢复】执行「{t[:10]}」回血仪"
    if any(k in t for k in ("灵感", "脑图", "点子", "目标", "计划")):
        return f"【星界拓印】封印「{t[:10]}」火种"
    prefixes_main = ["【主线讨伐】", "【精英副本】", "【核心战役】", "【破局行动】"]
    prefixes_side = ["【日常委托】", "【支线漫游】", "【公会杂务】", "【轻装任务】"]
    prefix = (prefixes_main if is_main else prefixes_side)[idx % 4]
    short = t[:12] + ("…" if len(t) > 12 else "")
    return f"{prefix}{short}"


def _hint_for_task(task_text: str, is_main: bool) -> str:
    if any(k in task_text for k in ("PPT", "ppt", "汇报", "方案", "论文")):
        return "先列 3 个大纲标题搭骨架，丑版先交出来再润色。"
    if any(k in task_text for k in ("Bug", "bug", "修复", "排查", "测试", "上线")):
        return "锁定最小复现路径，修完先打日志验证再推上线。"
    if any(k in task_text for k in ("邮件", "回复", "催", "对齐", "会议")):
        return "用『结论 + 截止时间 + 需要对方做什么』三句发完。"
    if any(k in task_text for k in ("睡", "喝水", "伸懒腰", "慢跑", "健身")):
        return "不用追求完美，动起来 10 分钟就算赢了今天。"
    if any(k in task_text for k in ("快递", "外卖", "打扫", "洗", "整理")):
        return "设个 5 分钟倒计时顺手清掉，桌面清爽精力会涨。"
    return "拆成 15 分钟能启动的第一小步，先斩半血！" if is_main else "顺路完成即可，做完给自己记一笔 XP。"


def _pick_npc_comment(npc_id: str, hero_title: str, vitals: dict, main_count: int) -> tuple[str, str]:
    npc = NPCS_BY_ID.get(npc_id, NPCS[0])
    slacking = vitals["slacking"]
    energy = vitals["energy"]
    sanity = vitals["sanity"]

    if npc_id == "mia":
        if energy < 42:
            comment = (
                f"啧啧，{hero_title}，你这精力槽都快闪红灯了还硬扛 {main_count} 条主线呢？"
                f"先喝口水把最要命的一只 BOSS 削半血，剩下的明天再砍，公会可不报销 ICU 医药费。"
            )
        elif slacking >= 65:
            comment = (
                f"哟，摸鱼嫌疑度飙到 {slacking}% 了！表面上在盘点宏大计划，心里已经滑出工位八百米了吧？"
                f"老实去清掉第 1 条主线，清完本接待员亲自批你光明正大休息半小时。"
            )
        else:
            comment = (
                f"不错嘛 {hero_title}，盘子看着挺吓人，其实拆完也就 {main_count} 个硬骨头。"
                f"按卷轴顺序逐个击破，稳扎稳打比原地内耗强一万倍，上吧！"
            )
    elif npc_id == "arcana":
        if sanity < 48:
            comment = (
                f"星象示警！{hero_title}周身散发出浓郁的『熬夜与焦虑黑雾』，精神稳定仅余 {sanity}%。"
                f"速速封印最喧嚣的主线魔物，莫让杂念吞噬你的灵台清明！"
            )
        elif slacking >= 65:
            comment = (
                f"哈哈，本座透过水晶球早已看穿——你体内『摆烂之魂』正以 {slacking}% 的魔力悄然觉醒！"
                f"若能反手斩下第一道主线封印，便是逆天改命之时。"
            )
        else:
            comment = (
                f"命运之轮已为你转动，{hero_title}！眼前 {main_count} 道主线试炼正是进阶契机。"
                f"且持咖啡秘药、凝神聚力，待卷轴尽数点亮，必将声名远扬！"
            )
    elif npc_id == "k900":
        if slacking >= 65:
            comment = (
                f"数据复盘显示：当前摸鱼指数高达 {slacking}%，核心任务 ROI 严重偏低。"
                f"建议立刻砍掉情绪内耗，把 {main_count} 条主线排成优先级矩阵，先打出第一个闭环 MVP。"
            )
        elif energy < 45:
            comment = (
                f"算力预警！当前精力水位 {energy}% 处于低效能区间。"
                f"不要用低质量熬夜拉高投入产出比，建议优先完成关键抓手任务，尽快补觉回血。"
            )
        else:
            comment = (
                f"整体基本盘稳健，{hero_title}已具备清晰的任务颗粒度。"
                f"今日主攻 {main_count} 个核心 KPI，保持单线程聚焦，晚间即可实现高质量下班闭环。"
            )
    else:  # neko404
        if slacking >= 65:
            comment = (
                f"喵~ 摸鱼雷达哔哔作响！{hero_title} 的摸鱼值已经涨到 {slacking}% 啦喵！"
                f"不过本喵才不骂你呢，先去敲掉第一只主线小怪，敲完就奖励自己一口好吃的喵~"
            )
        elif energy < 45:
            comment = (
                f"喵呜，你的电量只剩 {energy}% 快变红灯啦！再这么硬肝 CPU 真的要冒烟了喵！"
                f"记住先做最要紧的那 {min(2, main_count)} 件事，做完早点钻被窝充电喵~"
            )
        else:
            comment = (
                f"喵哈哈！{hero_title}今天状态在线哦！虽然面前排着 {main_count} 只讨伐目标，"
                f"但一只一只拍飞就好啦，本喵在屏幕这边给你全程加油喵~"
            )

    fortune = random.choice(npc["fortunes"])
    return comment, fortune


def run_offline_analysis(raw_text: str, npc_id: str, mood_id: str, hero_name: str) -> dict:
    text = (raw_text or "").strip()
    clauses = _split_clauses(text)
    if not clauses:
        clauses = ["理清今天最重要的 1 件事并开始动笔", "收拾手边杂物并喝杯水喘口气"]

    main_keywords = (
        "老板", "领导", "客户", "甲方", "PPT", "ppt", "汇报", "复盘", "报告", "论文",
        "Bug", "bug", "BUG", "修复", "白屏", "报错", "上线", "测试", "需求", "对齐",
        "会议", "邮件", "考试", "高数", "查重", "作业", "导师", "项目", "代码", "核心",
        "方案", "目标", "课程", "紧急", "DDL", "ddl", "初稿", "截止",
    )
    side_keywords = (
        "快递", "外卖", "打扫", "整理", "洗", "房间", "奶茶", "炸鸡", "喝水", "咖啡",
        "伸懒腰", "睡觉", "早点睡", "补觉", "闹钟", "慢跑", "健身", "电话", "爸妈",
        "看书", "读书", "排位", "追剧", "短视频", "游戏", "评论", "反馈",
    )
    slacking_words = ("摸鱼", "短视频", "刷手机", "追剧", "躺平", "摆烂", "打两把", "排位", "炸鸡", "已读不回", "鸽", "下午再说", "想睡", "奶茶", "吃灰")
    stress_words = ("崩溃", "紧急", "熬夜", "失眠", "睡不着", "凌晨", "没睡好", "嗡嗡", "焦虑", "快断了", "来不及", "白屏", "催", "截止", "DDL", "ddl", "早八", "迟到")
    creative_words = ("灵感", "点子", "脑图", "新技能", "设计", "网页", "项目", "学习", "逆袭", "读书", "自动化", "仪表盘", "优化")
    code_words = ("bug", "Bug", "代码", "上线", "测试", "布局", "日志", "Python", "网页", "项目", "回调", "接口")
    study_words = ("论文", "高数", "公式", "考试", "查重", "课程", "书", "读书", "笔记", "早八", "导师")

    low_text = text.lower()
    slack_hits = sum(1 for w in slacking_words if w.lower() in low_text)
    stress_hits = sum(1 for w in stress_words if w.lower() in low_text)
    creative_hits = sum(1 for w in creative_words if w.lower() in low_text)
    code_hits = sum(1 for w in code_words if w.lower() in low_text)
    study_hits = sum(1 for w in study_words if w.lower() in low_text)

    # Filter pure emotional filler out of quest list only when we have enough real tasks
    raw_main, raw_side = [], []
    for c in clauses:
        is_emo_only = (
            any(k in c for k in ("脑子已经", "疯狂想摸鱼", "结果一醒来", "睡不着", "本来打算", "TODO"))
            and len(clauses) >= 4
            and not any(k in c for k in main_keywords)
        )
        if is_emo_only:
            continue
        m_score = sum(1 for k in main_keywords if k in c)
        s_score = sum(1 for k in side_keywords if k in c)
        if m_score > s_score or (m_score > 0 and s_score == 0):
            raw_main.append(c)
        elif s_score > 0:
            raw_side.append(c)
        elif len(raw_main) < 2:
            raw_main.append(c)
        else:
            raw_side.append(c)

    if not raw_main and raw_side:
        raw_main.append(raw_side.pop(0))
    if not raw_main:
        raw_main.append(clauses[0])
    if not raw_side:
        raw_side.append("补水 200ml 并给眼睛放空 3 分钟")

    main_quests = []
    difficulties = ["BOSS", "精英", "紧急", "精英"]
    for i, task in enumerate(raw_main[:4]):
        xp = 180 if i == 0 else clamp(110 + (3 - i) * 20, 100, 220)
        main_quests.append({
            "id": f"m{i + 1}",
            "title": _rpg_title_for_task(task, True, i),
            "raw_task": task[:64],
            "difficulty": difficulties[i % len(difficulties)],
            "xp": xp,
            "hint": _hint_for_task(task, True),
            "done": False,
        })

    side_quests = []
    for i, task in enumerate(raw_side[:4]):
        xp = clamp(45 + (3 - i) * 10, 40, 90)
        side_quests.append({
            "id": f"s{i + 1}",
            "title": _rpg_title_for_task(task, False, i),
            "raw_task": task[:64],
            "tag": "日常" if i % 2 == 0 else "支线",
            "xp": xp,
            "hint": _hint_for_task(task, False),
            "done": False,
        })

    # Calculate vitals
    mood = MOODS_BY_ID.get(mood_id, MOODS[0])
    energy = clamp(72 - stress_hits * 7 - len(main_quests) * 3 + mood["energy_mod"], 18, 96)
    focus = clamp(64 + len(main_quests) * 4 + creative_hits * 3 - slack_hits * 6 + mood["focus_mod"], 20, 96)
    slacking = clamp(24 + slack_hits * 15 - stress_hits * 2 + mood["slacking_mod"], 8, 96)
    sanity = clamp(78 - stress_hits * 8 + (4 if "奶茶" in text or "炸鸡" in text else 0) + mood["sanity_mod"], 16, 96)

    vitals = {"energy": energy, "focus": focus, "slacking": slacking, "sanity": sanity}

    # Archetype & class
    if code_hits >= 2:
        archetype = "hacker"
        job_class = "暗夜代码术士"
        title = "上线前夜·爆肝除魔者" if stress_hits >= 2 else "赛博键盘织法者"
    elif study_hits >= 2:
        archetype = "mage"
        job_class = "星界学术大法师"
        title = "DDL 边缘·古籍疾走者" if stress_hits >= 1 else "秘典研习魔导士"
    elif slacking >= 62:
        archetype = "slacker"
        job_class = "深渊摸鱼潜行者"
        title = "工位隐身·锦鲤幻术师"
    elif creative_hits >= 2:
        archetype = "alchemist"
        job_class = "灵感赛博炼金师"
        title = "子夜拾光·造梦建筑师"
    else:
        archetype = "knight"
        job_class = "钢铁职场圣骑士"
        title = "周一突围·日程破晓剑"

    # Radar
    radar = {
        "execution": clamp(55 + len(main_quests) * 6 + (10 - slack_hits * 4), 25, 96),
        "focus": focus,
        "resilience": clamp(52 + stress_hits * 7 + (10 if energy >= 50 else -4), 25, 96),
        "slacking_skill": clamp(30 + slacking * 0.68, 18, 98),
        "creativity": clamp(48 + creative_hits * 11 + code_hits * 4, 28, 96),
        "luck": clamp(50 + (len(side_quests) * 6) + (12 if "奶茶" in text or "锦鲤" in text or "灵感" in text else 0) - stress_hits * 2, 24, 96),
    }

    score = int((energy + focus + (100 - slacking) + sanity + radar["execution"] + radar["creativity"]) / 6)
    if score >= 78:
        rank = "SSR"
    elif score >= 68:
        rank = "S+"
    elif score >= 58:
        rank = "S"
    elif score >= 46:
        rank = "A"
    else:
        rank = "B"
    combat_power = clamp(1200 + score * 48 + len(main_quests) * 180 + len(side_quests) * 90, 1200, 9999)

    # Buffs & debuffs
    buffs = []
    if stress_hits >= 1:
        buffs.append({"name": "DDL 肾上腺素", "type": "debuff", "icon": "🔥", "desc": f"精神稳定 -{min(20, stress_hits * 5)}%，但临时冲刺速度 +15%"})
    if "熬夜" in text or "失眠" in text or "睡不着" in text or "没睡好" in text or mood_id == "night_owl":
        buffs.append({"name": "黑眼圈光环", "type": "debuff", "icon": "🌑", "desc": "精力上限降低，夜晚灵感暴击率却诡异上升"})
    if slack_hits >= 1 or mood_id == "slacking":
        buffs.append({"name": "摸鱼隐身斗篷", "type": "buff", "icon": "🐟", "desc": "自动规避 30% 老板视线，需警惕时间吞噬"})
    if "咖啡" in text or "奶茶" in text or mood_id == "coffee":
        buffs.append({"name": "糖分/咖啡因注射", "type": "buff", "icon": "🧋", "desc": "短期内专注魔力 +12，傍晚可能触发犯困反弹"})
    if creative_hits >= 1 or code_hits >= 1:
        buffs.append({"name": "心流火种", "type": "buff", "icon": "✨", "desc": "一旦动笔开始 5 分钟，效率可触发连击倍增"})
    if len(main_quests) >= 3:
        buffs.append({"name": "多线程过载", "type": "debuff", "icon": "⚠️", "desc": "同时盯太多任务会掉血，建议一次只斩一只"})
    if len(buffs) < 3:
        buffs.append({"name": "勇者初醒", "type": "buff", "icon": "🛡️", "desc": "只要把碎片倒进熔炉，混乱就已经败了一半"})
    buffs = buffs[:5]

    # Loot drops
    loot_drops = [
        {"name": "神清气爽的准点下班券", "rarity": "传说", "icon": "👑", "desc": "清空主线后解锁，今晚心情 +40"},
        {"name": "冰镇续命快乐水", "rarity": "史诗", "icon": "🧪", "desc": "随时回血 25 点精力与好心情"},
        {"name": "无罪感躺平护符", "rarity": "稀有", "icon": "🧿", "desc": "刷半小时喜欢的内容也不再内耗"},
    ]
    if code_hits >= 1:
        loot_drops[0] = {"name": "零报错一次过绿灯石", "rarity": "传说", "icon": "💎", "desc": "上线不回滚，今晚安心睡大觉"}
    elif study_hits >= 1:
        loot_drops[0] = {"name": "查重率 3% 金色羽毛笔", "rarity": "传说", "icon": "🪶", "desc": "导师看过连连点头，顺利过关"}

    comment, fortune = _pick_npc_comment(npc_id, title, vitals, len(main_quests))
    npc = NPCS_BY_ID.get(npc_id, NPCS[0])

    return {
        "ok": True,
        "mode": "offline",
        "is_real_ai": False,
        "hero": {
            "name": (hero_name or "无名冒险者").strip()[:16] or "无名冒险者",
            "title": title,
            "job_class": job_class,
            "avatar_archetype": archetype,
            "rank": rank,
            "combat_power": combat_power,
            "summary_tag": f"主线 {len(main_quests)} · 支线 {len(side_quests)} · {'高压冲刺' if stress_hits >= 2 else ('惬意摸鱼' if slacking >= 62 else '稳步推进')}",
        },
        "vitals": vitals,
        "radar": radar,
        "buffs": buffs,
        "main_quests": main_quests,
        "side_quests": side_quests,
        "loot_drops": loot_drops,
        "npc": {
            "id": npc["id"],
            "name": npc["name"],
            "display_name": npc["display_name"],
            "icon": npc["icon"],
            "comment": comment,
            "fortune": fortune,
        },
    }


def build_rpg_prompt(raw_text: str, npc: dict, mood: dict, hero_name: str) -> str:
    return (
        "你是一个「赛博 RPG 个人状态提炼器」，要把用户输入的杂乱待办/聊天记录/笔记提炼成极具趣味又真实有用的游戏角色状态面板。\n"
        f"当前点评 NPC 人设：{npc['persona_prompt']}\n"
        f"玩家昵称：{(hero_name or '无名冒险者').strip()[:16]}\n"
        f"玩家自选状态修正：{mood['label']}\n\n"
        "【玩家输入的原始碎片】\n"
        f"{raw_text[:2500]}\n\n"
        "【输出要求】\n"
        "请只输出一个严格合法的 JSON 对象（不要用 markdown 解释文字），字段必须严格如下：\n"
        "{\n"
        '  "hero": {\n'
        '    "title": "中二且精准的4~10字称号",\n'
        '    "job_class": "4~8字职业名",\n'
        '    "avatar_archetype": "只能从 hacker / mage / knight / slacker / alchemist 中选一个",\n'
        '    "rank": "只能从 SSR / S+ / S / A / B 中选一个",\n'
        '    "combat_power": 1200到9999之间的整数,\n'
        '    "summary_tag": "不超过18字的状态标签"\n'
        "  },\n"
        '  "vitals": { "energy": 0-100整数, "focus": 0-100整数, "slacking": 0-100整数, "sanity": 0-100整数 },\n'
        '  "radar": { "execution": 0-100, "focus": 0-100, "resilience": 0-100, "slacking_skill": 0-100, "creativity": 0-100, "luck": 0-100 },\n'
        '  "buffs": [ { "name": "芯片名", "type": "buff或debuff", "icon": "单个emoji", "desc": "幽默说明" } ],\n'
        '  "main_quests": [ { "title": "RPG化主线标题", "raw_task": "对应真实任务", "difficulty": "BOSS/精英/紧急", "xp": 100-220整数, "hint": "1句实用可执行建议" } ],\n'
        '  "side_quests": [ { "title": "RPG化支线标题", "raw_task": "对应真实小事", "tag": "支线/日常", "xp": 40-90整数, "hint": "1句实用建议" } ],\n'
        '  "loot_drops": [ { "name": "趣味掉落奖励名", "rarity": "传说/史诗/稀有", "icon": "单个emoji", "desc": "一句鼓励" } ],\n'
        '  "npc": { "comment": "符合NPC口癖的60~120字毒舌又暖心点评", "fortune": "一句今日勇者宜忌签" }\n'
        "}\n"
        "注意：main_quests 给 2~4 条，side_quests 给 2~4 条，buffs 给 3~5 条，loot_drops 给 2~3 条。务必忠实提取用户原文里的真实待办，不要编造不存在的任务。"
    )


def normalize_rpg_result(parsed: dict, mode: str, npc_id: str, hero_name: str) -> dict:
    npc = NPCS_BY_ID.get(npc_id, NPCS[0])
    hero_in = parsed.get("hero") if isinstance(parsed.get("hero"), dict) else {}
    vitals_in = parsed.get("vitals") if isinstance(parsed.get("vitals"), dict) else {}
    radar_in = parsed.get("radar") if isinstance(parsed.get("radar"), dict) else {}

    archetype = str(hero_in.get("avatar_archetype", "knight")).strip().lower()
    if archetype not in ("hacker", "mage", "knight", "slacker", "alchemist"):
        archetype = "knight"
    rank = str(hero_in.get("rank", "S")).strip().upper()
    if rank not in ("SSR", "S+", "S", "A", "B"):
        rank = "S"

    def _int_val(d: dict, key: str, default: int, lo: int = 0, hi: int = 100) -> int:
        try:
            return clamp(int(round(float(d.get(key, default)))), lo, hi)
        except Exception:
            return default

    vitals = {
        "energy": _int_val(vitals_in, "energy", 60),
        "focus": _int_val(vitals_in, "focus", 60),
        "slacking": _int_val(vitals_in, "slacking", 35),
        "sanity": _int_val(vitals_in, "sanity", 65),
    }
    radar = {
        "execution": _int_val(radar_in, "execution", 62),
        "focus": _int_val(radar_in, "focus", vitals["focus"]),
        "resilience": _int_val(radar_in, "resilience", 60),
        "slacking_skill": _int_val(radar_in, "slacking_skill", vitals["slacking"]),
        "creativity": _int_val(radar_in, "creativity", 65),
        "luck": _int_val(radar_in, "luck", 60),
    }

    buffs_raw = parsed.get("buffs") if isinstance(parsed.get("buffs"), list) else []
    buffs = []
    for b in buffs_raw[:5]:
        if isinstance(b, dict) and b.get("name"):
            buffs.append({
                "name": str(b.get("name", ""))[:18],
                "type": "debuff" if str(b.get("type", "")).lower() == "debuff" else "buff",
                "icon": str(b.get("icon", "✨"))[:4],
                "desc": str(b.get("desc", ""))[:60],
            })
    if not buffs:
        buffs.append({"name": "勇者觉醒", "type": "buff", "icon": "✨", "desc": "已进入今日任务讨伐状态"})

    main_raw = parsed.get("main_quests") if isinstance(parsed.get("main_quests"), list) else []
    main_quests = []
    for i, q in enumerate(main_raw[:5]):
        if isinstance(q, dict) and (q.get("title") or q.get("raw_task")):
            diff = str(q.get("difficulty", "精英")).strip()
            if diff not in ("BOSS", "精英", "紧急"):
                diff = "BOSS" if i == 0 else "精英"
            main_quests.append({
                "id": f"m{i + 1}",
                "title": str(q.get("title") or q.get("raw_task"))[:34],
                "raw_task": str(q.get("raw_task") or q.get("title"))[:72],
                "difficulty": diff,
                "xp": _int_val(q, "xp", 140, 80, 260),
                "hint": str(q.get("hint") or "拆成 15 分钟的小步骤先启动。")[:70],
                "done": False,
            })

    side_raw = parsed.get("side_quests") if isinstance(parsed.get("side_quests"), list) else []
    side_quests = []
    for i, q in enumerate(side_raw[:5]):
        if isinstance(q, dict) and (q.get("title") or q.get("raw_task")):
            side_quests.append({
                "id": f"s{i + 1}",
                "title": str(q.get("title") or q.get("raw_task"))[:34],
                "raw_task": str(q.get("raw_task") or q.get("title"))[:72],
                "tag": "日常" if str(q.get("tag", "")) == "日常" else "支线",
                "xp": _int_val(q, "xp", 55, 25, 110),
                "hint": str(q.get("hint") or "顺手做完即领奖励。")[:70],
                "done": False,
            })

    loot_raw = parsed.get("loot_drops") if isinstance(parsed.get("loot_drops"), list) else []
    loot_drops = []
    for l_item in loot_raw[:4]:
        if isinstance(l_item, dict) and l_item.get("name"):
            rarity = str(l_item.get("rarity", "稀有")).strip()
            if rarity not in ("传说", "史诗", "稀有"):
                rarity = "稀有"
            loot_drops.append({
                "name": str(l_item.get("name"))[:22],
                "rarity": rarity,
                "icon": str(l_item.get("icon", "🎁"))[:4],
                "desc": str(l_item.get("desc", ""))[:50],
            })
    if not loot_drops:
        loot_drops.append({"name": "安心休息通行证", "rarity": "史诗", "icon": "🎟️", "desc": "清完主线即可兑换"})

    npc_in = parsed.get("npc") if isinstance(parsed.get("npc"), dict) else {}
    comment = str(npc_in.get("comment", "")).strip()
    fortune = str(npc_in.get("fortune", "")).strip()
    if not comment or not fortune:
        fallback_c, fallback_f = _pick_npc_comment(npc_id, str(hero_in.get("title") or "勇者"), vitals, len(main_quests))
        comment = comment or fallback_c
        fortune = fortune or fallback_f

    return {
        "ok": True,
        "mode": mode,
        "is_real_ai": mode in ("bridge", "api"),
        "hero": {
            "name": (hero_name or "无名冒险者").strip()[:16] or "无名冒险者",
            "title": str(hero_in.get("title") or "赛博破局勇者")[:20],
            "job_class": str(hero_in.get("job_class") or "全能冒险者")[:14],
            "avatar_archetype": archetype,
            "rank": rank,
            "combat_power": _int_val(hero_in, "combat_power", 4200, 1000, 9999),
            "summary_tag": str(hero_in.get("summary_tag") or f"主线 {len(main_quests)} · 支线 {len(side_quests)}")[:24],
        },
        "vitals": vitals,
        "radar": radar,
        "buffs": buffs,
        "main_quests": main_quests,
        "side_quests": side_quests,
        "loot_drops": loot_drops,
        "npc": {
            "id": npc["id"],
            "name": npc["name"],
            "display_name": npc["display_name"],
            "icon": npc["icon"],
            "comment": comment[:220],
            "fortune": fortune[:80],
        },
    }


def run_bridge_analysis(raw_text: str, npc_id: str, mood_id: str, hero_name: str) -> dict:
    ensure_bridge_hub_silent()
    status = check_bridge_status()
    if not status["hub_running"]:
        return {
            "ok": False,
            "error": "本地 Edge Gemini 桥接服务未启动。请确认本机已安装 edge-gemini-bridge，或先切换到「API 极速」/「本地引擎」模式。",
        }
    if not status["connected"]:
        return {
            "ok": False,
            "error": "未检测到 Edge 中已打开并登录的 Gemini 标签页。请先手动在 Edge 打开 gemini.google.com，或切到「API 极速」/「本地引擎」模式。",
        }

    npc = NPCS_BY_ID.get(npc_id, NPCS[0])
    mood = MOODS_BY_ID.get(mood_id, MOODS[0])
    prompt = build_rpg_prompt(raw_text, npc, mood, hero_name)

    try:
        code, res = http_json(
            "POST",
            f"{BRIDGE_HUB_URL}/client/dispatch",
            payload={"type": "RUN_PROMPT", "prompt": prompt, "new_chat": True, "timeout": 120.0},
            timeout=130.0,
        )
    except Exception:
        return {
            "ok": False,
            "error": "向 Edge Gemini 桥接发送请求超时或连接断开。请确认 Edge 页面未关闭后重试。",
        }

    if code != 200 or not isinstance(res, dict) or not res.get("ok"):
        err_detail = res.get("error") if isinstance(res, dict) else str(res)
        return {
            "ok": False,
            "error": f"Edge 网页端 Gemini 返回异常：{err_detail or '请检查 Edge 中的 Gemini 页面状态'}",
        }

    try:
        parsed = extract_json_payload(str(res.get("text", "")))
    except Exception:
        return {
            "ok": False,
            "error": "网页端 Gemini 这一次没有按固定 JSON 格式返回，请再点一次「提炼勇者状态」重试。",
        }

    return normalize_rpg_result(parsed, "bridge", npc_id, hero_name)


def run_api_analysis(raw_text: str, npc_id: str, mood_id: str, hero_name: str, api_config: dict | None) -> dict:
    cfg = api_config or {}
    provider = str(cfg.get("provider", "openai_compat")).strip()
    api_key = str(cfg.get("api_key", "")).strip()
    base_url = str(cfg.get("base_url", "")).strip().rstrip("/")
    model = str(cfg.get("model", "")).strip()

    if not api_key:
        return {
            "ok": False,
            "error": "请先点击右上角「⚙️ API」填写 API Key（密钥仅保存在本机浏览器，不写入代码或日志）。",
        }

    npc = NPCS_BY_ID.get(npc_id, NPCS[0])
    mood = MOODS_BY_ID.get(mood_id, MOODS[0])
    prompt = build_rpg_prompt(raw_text, npc, mood, hero_name)

    if provider == "gemini":
        model_name = model or "gemini-2.5-flash"
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model_name, safe='')}:generateContent?key={urllib.parse.quote(api_key, safe='')}"
        )
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.8, "responseMimeType": "application/json"},
        }
        try:
            code, data = http_json("POST", endpoint, payload=payload, timeout=60.0)
        except Exception:
            return {"ok": False, "error": "连接 Gemini API 超时或网络不可达，请检查网络环境或稍后重试。"}

        if code != 200 or not isinstance(data, dict):
            return {"ok": False, "error": f"Gemini API 请求失败（状态码 {code}），请核对 API Key 与模型名是否正确。"}

        try:
            raw_reply = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = extract_json_payload(raw_reply)
        except Exception:
            return {"ok": False, "error": "Gemini 返回内容无法解析为状态栏 JSON，请重试一次。"}

        return normalize_rpg_result(parsed, "api", npc_id, hero_name)

    if not base_url:
        base_url = "https://api.deepseek.com/v1"
    if not model:
        model = "deepseek-chat"
    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"

    payload = {
        "model": model,
        "temperature": 0.8,
        "messages": [
            {"role": "system", "content": "你只输出严格合法的 JSON 对象，不要包含任何多余文字。"},
            {"role": "user", "content": prompt},
        ],
    }
    headers = {"Authorization": f"Bearer {api_key}"}

    try:
        code, data = http_json("POST", endpoint, payload=payload, headers=headers, timeout=60.0)
    except Exception:
        return {"ok": False, "error": "连接自定义 API 接口超时或地址不可达，请检查 Base URL 与网络状态。"}

    if code != 200 or not isinstance(data, dict):
        msg = ""
        if isinstance(data, dict):
            err_obj = data.get("error")
            if isinstance(err_obj, dict):
                msg = str(err_obj.get("message", ""))[:120]
        return {
            "ok": False,
            "error": f"API 接口返回错误（状态码 {code}）：{msg or '请检查 API Key、余额或模型名称'}",
        }

    try:
        raw_reply = data["choices"][0]["message"]["content"]
        parsed = extract_json_payload(raw_reply)
    except Exception:
        return {"ok": False, "error": "大模型返回格式不规范，请再点一次「提炼勇者状态」重试。"}

    return normalize_rpg_result(parsed, "api", npc_id, hero_name)


def reroll_npc_roast(npc_id: str, hero_title: str, vitals: dict, main_count: int, prev_comment: str = "") -> dict:
    npc = NPCS_BY_ID.get(npc_id, NPCS[0])
    slacking = clamp(int(vitals.get("slacking", 35)), 0, 100)
    energy = clamp(int(vitals.get("energy", 60)), 0, 100)
    focus = clamp(int(vitals.get("focus", 60)), 0, 100)

    pools = {
        "mia": [
            f"看好了 {hero_title}，你的专注魔力目前 {focus}%。挑最不顺眼的那条主线先砍一刀，手感一来挡都挡不住！",
            f"公会统计过：90% 觉得自己今天完不成的勇者，在动笔 10 分钟后都真香了。你也别例外，快去！",
            f"能量 {energy}% 不算满血，但清掉 1 条主线 + 1 条支线就能稳稳交差。记得留点血槽给晚上的自己。",
            f"摸鱼雷达显示 {slacking}%——放心，本接待员不说你偷懒，只催你把第 1 项砍出个开头。",
        ],
        "arcana": [
            f"秘法箴言：以 {focus}% 专注之力凝聚一点，远胜漫天散落的千百念头。{hero_title}，启程吧！",
            f"星辰低语道：你所畏惧的那条主线，其实不过是纸糊的幻象妖魔。踏前一步，它自会溃散！",
            f"当前精力灵泉余 {energy}%，宜以茶水润喉、以清单镇心，切忌被无关杂音打断施法。",
            f"就算体内摸鱼暗影高达 {slacking}%，只要点亮眼前 {main_count} 枚主线符文，依旧能封神归来！",
        ],
        "k900": [
            f"更新评估：{hero_title} 当前精力 {energy}% / 专注 {focus}%。建议执行『番茄钟 25+5』，先产出一个可交付草稿。",
            f"不要和完美主义死磕。今天这 {main_count} 条主线做到 80 分就远超平均线，剩下 20 分留给复盘迭代。",
            f"警告：摸鱼值 {slacking}% 正在吞噬你的黄金专注窗口。关掉多余标签页，给大脑腾出物理内存！",
            f"把每件烦心事转化成勾选框，每划掉一个都是正向多巴胺赋能。现在立刻启动 TOP1 抓手！",
        ],
        "neko404": [
            f"喵~ 摸鱼值 {slacking}% 的 {hero_title} 被抓包啦！惩罚你先伸个大懒腰，然后马上开工 5 分钟喵！",
            f"你今天已经把脑子里乱糟糟的线团倒出来整理好啦，光这一步就已经超过昨晚的自己了喵~",
            f"专注值 {focus}% 刚刚好够砍掉第 1 只小怪喵！完成记得在右边狠狠点打勾，本喵放烟花给你看喵！",
            f"电量 {energy}% 也要记得喝水眨眼睛哦，做完这 {main_count} 条主线就去享受属于自己的自由时间喵~",
        ],
    }
    candidates = pools.get(npc_id, pools["mia"])
    fresh = [c for c in candidates if c != prev_comment] or candidates
    comment = random.choice(fresh)
    fortune = random.choice(npc["fortunes"])
    return {
        "ok": True,
        "npc_id": npc["id"],
        "npc_name": npc["name"],
        "display_name": npc["display_name"],
        "icon": npc["icon"],
        "comment": comment,
        "fortune": fortune,
    }


class StatusBarHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[赛博RPG状态栏] {self.address_string()} - {fmt % args}\n")

    def _send_bytes(self, code: int, content_type: str, body: bytes):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(code, "application/json; charset=utf-8", body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 512_000:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/favicon.ico":
            self._send_bytes(204, "image/x-icon", b"")
            return

        if path == "/" or path == "/index.html":
            index_file = STATIC_DIR / "index.html"
            if not index_file.exists():
                self._send_json(404, {"ok": False, "error": "找不到前端首页文件 index.html"})
                return
            self._send_bytes(200, "text/html; charset=utf-8", index_file.read_bytes())
            return

        if path.startswith("/static/"):
            rel = path[len("/static/") :]
            target = (STATIC_DIR / rel).resolve()
            if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
                self._send_json(404, {"ok": False, "error": "静态资源不存在"})
                return
            suffix = target.suffix.lower()
            ctype = {
                ".css": "text/css; charset=utf-8",
                ".js": "application/javascript; charset=utf-8",
                ".html": "text/html; charset=utf-8",
                ".svg": "image/svg+xml",
            }.get(suffix, "application/octet-stream")
            self._send_bytes(200, ctype, target.read_bytes())
            return

        if path == "/api/status":
            public_npcs = [
                {
                    "id": n["id"],
                    "name": n["name"],
                    "display_name": n["display_name"],
                    "icon": n["icon"],
                    "role": n["role"],
                    "theme_color": n["theme_color"],
                }
                for n in NPCS
            ]
            public_moods = [{"id": m["id"], "label": m["label"]} for m in MOODS]
            self._send_json(
                200,
                {
                    "ok": True,
                    "version": VERSION,
                    "bridge": check_bridge_status(),
                    "npcs": public_npcs,
                    "moods": public_moods,
                    "samples": SAMPLES,
                },
            )
            return

        self._send_json(404, {"ok": False, "error": "接口不存在"})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        try:
            body = self._read_json()
        except Exception:
            self._send_json(400, {"ok": False, "error": "请求数据格式不正确，请刷新页面后重试。"})
            return

        if parsed.path == "/api/analyze":
            mode = str(body.get("mode", "offline")).strip()
            if mode not in ("offline", "bridge", "api"):
                self._send_json(400, {"ok": False, "error": "不支持的运行模式。"})
                return

            raw_text = str(body.get("raw_text", "")).strip()
            if not raw_text:
                self._send_json(400, {"ok": False, "error": "碎片熔炉还是空的！先粘贴一段待办、聊天记录或点「🎲 塞入样本」。"})
                return

            npc_id = str(body.get("npc_id", "mia")).strip()
            if npc_id not in NPCS_BY_ID:
                npc_id = "mia"
            mood_id = str(body.get("mood_id", "auto")).strip()
            if mood_id not in MOODS_BY_ID:
                mood_id = "auto"
            hero_name = str(body.get("hero_name", "无名冒险者")).strip()[:16] or "无名冒险者"

            if mode == "offline":
                res = run_offline_analysis(raw_text, npc_id, mood_id, hero_name)
            elif mode == "bridge":
                res = run_bridge_analysis(raw_text, npc_id, mood_id, hero_name)
            else:
                res = run_api_analysis(raw_text, npc_id, mood_id, hero_name, body.get("api_config"))

            self._send_json(200 if res.get("ok") else 400, res)
            return

        if parsed.path == "/api/reroll_roast":
            npc_id = str(body.get("npc_id", "mia")).strip()
            if npc_id not in NPCS_BY_ID:
                npc_id = "mia"
            hero_title = str(body.get("hero_title", "赛博勇者")).strip()[:20] or "赛博勇者"
            vitals = body.get("vitals") if isinstance(body.get("vitals"), dict) else {}
            try:
                main_count = clamp(int(body.get("main_count", 2)), 0, 10)
            except Exception:
                main_count = 2
            prev_comment = str(body.get("prev_comment", "")).strip()
            res = reroll_npc_roast(npc_id, hero_title, vitals, main_count, prev_comment)
            self._send_json(200, res)
            return

        self._send_json(404, {"ok": False, "error": "接口不存在"})


def main():
    parser = argparse.ArgumentParser(description="赛博 RPG 状态栏 v2.0 本地服务（零依赖 Python 3.12）")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认 127.0.0.1）")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", str(DEFAULT_PORT))), help="端口（默认 8790）")
    args = parser.parse_args()

    try:
        server = ThreadingHTTPServer((args.host, args.port), StatusBarHandler)
    except OSError as exc:
        print(f"[启动失败] 端口 {args.port} 可能已被其他程序占用（详情：{exc}）。可改用 python server.py --port 8798 启动。", flush=True)
        sys.exit(1)

    print("==========================================")
    print(f"  赛博 RPG 状态栏 v{VERSION} 已启动！")
    print(f"  浏览器访问: http://{args.host}:{args.port}")
    print("  按 Ctrl+C 可随时关闭服务")
    print("==========================================", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭赛博 RPG 状态栏服务...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
