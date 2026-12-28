"""Rebuilds apps/web/src/components/icons from the Phosphor SVG files (@phosphor-icons/core, MIT licence).

Usage: python scripts/generate-icons.py <path to @phosphor-icons/core/assets>
One small file per icon, so a page downloads only the icons it draws. Every icon has the regular drawing; those in FULL
also have the filled and two-tone drawings used by menus, tabs and tinted tiles.
The exported names are the ones the app has always used, so a page imports `Home`, not `House`.
"""
import os
import re
import sys

MAP = """Activity=pulse AlarmClock=alarm AlertCircle=warning-circle AlertTriangle=warning ArrowDownUp=arrows-down-up
ArrowRightLeft=arrows-left-right BadgeCheck=seal-check Ban=prohibit Banknote=money BarChart3=chart-bar BriefcaseBusiness=briefcase
Building2=buildings CalendarClock=calendar-dots CalendarDays=calendar-dots CalendarOff=calendar-x CalendarRange=calendar-blank
CheckCheck=checks CheckCircle2=check-circle ChevronDown=caret-down ChevronLeft=caret-left ChevronRight=caret-right ChevronUp=caret-up
ChevronsDownUp=arrows-in-line-vertical ChevronsUpDown=caret-up-down CircleAlert=warning-circle CircleCheck=check-circle
CircleCheckBig=check-circle CircleDot=radio-button CircleHelp=question ClipboardCheck=clipboard-text ClipboardList=clipboard-text
ClipboardPaste=clipboard Clock3=clock Columns2=columns Columns3=kanban Construction=barricade Contact=address-book CopyPlus=copy-simple
CornerDownLeft=arrow-elbow-down-left CornerDownRight=arrow-elbow-down-right Delete=backspace Equal=equals EqualNot=not-equals
ExternalLink=arrow-square-out EyeOff=eye-slash FileCheck2=file-text FilePenLine=note-pencil FilePlus2=file-plus
FileSpreadsheet=table FileUp=file-arrow-up Filter=funnel FlaskConical=flask FolderCheck=folder-simple Gem=diamond Heading=text-h
HelpCircle=question History=clock-counter-clockwise Home=house Import=download Inbox=tray IndianRupee=currency-inr KeyRound=key
Layers=stack LayoutDashboard=squares-four LayoutGrid=dots-nine LayoutTemplate=layout Link2=link ListFilter=funnel-simple
ListTodo=list-checks ListTree=tree-structure Loader2=circle-notch LoaderCircle=circle-notch LocateFixed=crosshair LogIn=sign-in
LogOut=sign-out Mail=envelope-simple Maximize=corners-out Maximize2=arrows-out-simple Menu=list Merge=git-merge
MessageCircle=whatsapp-logo MessageCircleQuestion=chat-circle-dots MessageSquare=chat MessageSquareMore=chat-dots
MessageSquarePlus=chat-circle-text MessageSquareText=chat-text MessagesSquare=chats Mic=microphone MicOff=microphone-slash
MoreHorizontal=dots-three MoreVertical=dots-three-vertical MousePointer2=cursor OctagonX=x-circle Orbit=planet
PackageCheck=package PackageOpen=package PanelLeftClose=sidebar-simple PanelLeftOpen=sidebar PhoneMissed=phone-x PhoneOff=phone-slash
PieChart=chart-pie-slice Pin=push-pin ReceiptIndianRupee=receipt Redo2=arrow-u-up-right RefreshCw=arrows-clockwise Repeat2=repeat
RotateCcw=arrow-counter-clockwise RotateCw=arrow-clockwise Rows3=rows Save=floppy-disk Search=magnifying-glass Send=paper-plane-tilt
SendHorizontal=paper-plane-right Settings=gear-six Settings2=sliders-horizontal ShieldAlert=shield-warning ShieldBan=shield-slash
Smartphone=device-mobile Sparkles=sparkle Split=arrows-split Store=storefront Tags=tag TerminalSquare=terminal-window TestTube2=test-tube
TimerOff=timer Trash2=trash TrendingUp=trend-up TriangleAlert=warning Type=text-t Undo2=arrow-u-up-left Unlink=link-break
UserCog=user-gear UserRound=user UserRoundCheck=user-check UserRoundPlus=user-plus UserX=user-minus UsersRound=users-three
Wand2=magic-wand Waypoints=path Wifi=wifi-high WifiOff=wifi-slash Workflow=flow-arrow Zap=lightning"""
# Names the premium design adds.
EXTRA = """DotsNine=dots-nine Fingerprint=fingerprint ClockUser=clock-user MapPin=map-pin SignIn=sign-in SignOut=sign-out
WhatsApp=whatsapp-logo PhoneCall=phone-call PhoneOutgoing=phone-outgoing PhoneIncoming=phone-incoming PhoneEnded=phone-disconnect
PhonePause=phone-pause Power=power Prohibit=prohibit Fire=fire Snowflake=snowflake CloseCircle=x-circle SkipForward=skip-forward
PlaneTakeoff=airplane-takeoff Receipt=receipt BellRinging=bell-ringing Cake=cake ChartLine=chart-line-up CalendarCheck=calendar-check
UsersThree=users-three DiamondsFour=diamonds-four Waveform=waveform IdCard=identification-badge Kanban=kanban ListBullets=list-bullets
CheckSquareOffset=check-square-offset TrendDown=trend-down Hash=hash Megaphone=megaphone CalendarBlank=calendar-dots NotePencil=note-pencil
Hourglass=hourglass-medium CircleHalf=circle-half Question=question SquaresFour=squares-four PhoneSlash=phone-slash ClockClockwise=clock-clockwise
ThumbsUp=thumbs-up ThumbsDown=thumbs-down"""
FULL = set("""Home CheckCircle2 Bell DotsNine LayoutGrid ClockUser PhoneCall Phone UsersThree Users UserPlus BarChart3 Workflow ClipboardList
CalendarDays CalendarCheck FileText PlaneTakeoff History PhoneOutgoing BellRinging Store ChartLine Gift Diamond DiamondsFour Megaphone
Settings Sparkles IdCard Receipt Waveform SquaresFour LayoutDashboard Send MessageCircle WhatsApp Fire Sun Snowflake CloseCircle
PhoneSlash PhoneEnded PhonePause Power Prohibit ClockClockwise SkipForward SignIn SignOut MapPin CheckSquareOffset FileSpreadsheet TerminalSquare
CalendarClock CalendarPlus ShoppingBag Cake Mic Repeat ListChecks SlidersHorizontal Wallet Package Star Clock Clock3 Hourglass
UserRound Tag Database Gauge Kanban Lightbulb ShieldCheck Contact Camera Trophy Target UserCheck Building2 MoreHorizontal AlertTriangle
Radio ListTree Inbox Layers BriefcaseBusiness Zap Mail Repeat2 Archive MessageSquareText ThumbsUp ThumbsDown Play Pause CalendarOff PhoneIncoming PhoneMissed Smartphone Gem""".split())

root = sys.argv[1]
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
source = os.path.join(here, "apps/web/src")
out = os.path.join(source, "components/icons")
kebab = lambda name: re.sub(r"(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z0-9])(?=[A-Z][a-z])", "-", name).lower()
table = dict(pair.split("=") for pair in (MAP + " " + EXTRA).split())
used = set(table)
for folder, _, files in os.walk(source):
    for file in files:
        if file.endswith((".ts", ".tsx")) and folder != out:
            text = open(os.path.join(folder, file), encoding="utf-8").read()
            for match in re.finditer(r'import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"(?:lucide-react|@/components/icons)"', text):
                used |= {re.sub(r"^\s*type\s+", "", item).strip().split(" as ")[0].strip() for item in match.group(1).split(",")}
used -= {"", "LucideIcon", "IconProps", "IconType"}


def drawing(name, weight):
    suffix = "" if weight == "regular" else f"-{weight}"
    text = open(os.path.join(root, weight, f"{name}{suffix}.svg"), encoding="utf-8").read()
    return re.findall(r"<path ([^>]*?)/>", text), text


def d(attributes):
    return re.search(r'd="([^"]+)"', attributes).group(1)


os.makedirs(out, exist_ok=True)
for file in os.listdir(out):
    if file not in ("createIcon.tsx",):
        os.remove(os.path.join(out, file))
lines = []
for name in sorted(used | FULL):
    shape = table.get(name, kebab(name))
    if not os.path.exists(os.path.join(root, "regular", shape + ".svg")):
        sys.exit(f"No Phosphor drawing for {name} ({shape})")
    paths, _ = drawing(shape, "regular")
    body = [f'"{" ".join(d(p) for p in paths)}"']
    if name in FULL:
        fill, _ = drawing(shape, "fill")
        duo, _ = drawing(shape, "duotone")
        body += [f'"{" ".join(d(p) for p in fill)}"', f'"{" ".join(d(p) for p in duo if "opacity" in p)}"']
    open(os.path.join(out, name + ".ts"), "w", encoding="utf-8", newline="\n").write(
        f'import {{ createIcon }} from "./createIcon";\nexport const {name} = /*#__PURE__*/ createIcon({", ".join(body)});\n')
    lines.append(f'export {{ {name} }} from "./{name}";')
open(os.path.join(out, "index.ts"), "w", encoding="utf-8", newline="\n").write(
    "// Generated by scripts/generate-icons.py from Phosphor Icons (MIT, https://phosphoricons.com). Do not edit by hand.\n"
    'export type { IconProps, IconType, LucideIcon } from "./createIcon";\n' + "\n".join(lines) + "\n")
print(len(lines), "icons")
