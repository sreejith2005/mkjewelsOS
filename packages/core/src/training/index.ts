import type { PageId } from "../roleMenu.ts";
import type { PermissionKey } from "../permissions/catalog.ts";

/**
 * The lessons of Training Videos (docs/TRAINING_VIDEOS.md) and of the first-run journey, one per section.
 *
 * A person gets exactly the lessons of what they can open: `page` is asked through the same section check as the menu
 * and `permission` through the same permissions as the screen, never a list of roles. The steps are what the video
 * shows, in its order; when a screen in a lesson changes, change the step and record that video again.
 */
export type TrainingLesson = Readonly<{
  /** Also the file name of the video. */
  id: string;
  /** The section it teaches; null for what everyone needs. */
  page: PageId | null;
  /** Needed as well as the section, for lessons about managing others. */
  permission?: PermissionKey;
  title: string;
  /** One line: what the section is for. */
  summary: string;
  steps: readonly string[];
  /** Shown in the first-run journey, which keeps to the main sections. */
  journey?: boolean;
}>;

export const TRAINING_LESSONS = [
  { id: "start", page: null, title: "Getting started", summary: "Sign in and find your way around.",
    steps: ["Sign in with your username and password", "Open the menu to see your sections", "Search for any section or page", "Open your account from your initials"] },
  { id: "home", page: "home", title: "Home", summary: "Your day on one screen.", journey: true,
    steps: ["See how many tasks are left today", "Check in from Home", "Start with the first task in Do next", "Look at the week and what is due"] },
  { id: "tasks", page: "checklist_tasks", title: "Tasks", summary: "Finish your work and give work to others.", journey: true,
    steps: ["See your routine work in My tasks", "Find one-time work on the page Given by me", "Open a task to read it and complete it", "Press Create task to give work to someone", "Plan with the calendar"] },
  { id: "attendance", page: "attendance", permission: "attendance.check_in", title: "Attendance", summary: "Check in, fix a day and apply for leave.", journey: true,
    steps: ["Check in when you are at the store", "See your days and ask for a correction", "Apply for leave", "Open your salary slips"] },
  { id: "team_attendance", page: "attendance", permission: "attendance.view_team", title: "Team attendance", summary: "Who is in, who is late and what needs approval.",
    steps: ["See who is in, late or on leave", "Read the register by day, week or month", "Answer requests, if you review them"] },
  { id: "calls", page: "calls", permission: "crm.make_calls", title: "Calls", summary: "Call your clients and record the result.", journey: true,
    steps: ["Call the next client", "Work through your To call list", "Return the follow-ups that are due", "Find any call in the call log"] },
  { id: "crm", page: "crm", title: "CRM", summary: "Walk-ins, follow-ups and every client's history.", journey: true,
    steps: ["Register a client with New Walk-in", "Call back the follow-ups that are due", "Win back clients who did not buy", "Find any client", "Read the walk-in dashboard"] },
  { id: "forms", page: "forms_library", title: "Forms Library", summary: "Every form you can fill, in one place.", journey: true,
    steps: ["Find the form you need", "Fill it and submit", "See the forms you sent"] },
  { id: "fms", page: "fms_builder", title: "FMS", summary: "Work that moves from person to person.",
    steps: ["See the workflows you can open", "Find your own steps under Tasks, FMS", "Press Open work and finish your part"] },
  { id: "notifications", page: "notifications", title: "Notifications", summary: "New work and reminders.",
    steps: ["Open the bell", "Press Open to go to the work", "Mark messages as read"] },
  { id: "reports", page: "reports", title: "Reports", summary: "How the work is going.", journey: true,
    steps: ["Choose 7, 14 or 30 days", "Read the main figures", "Open a tab for the details"] },
  { id: "task_control", page: "task_templates", title: "Task Control", summary: "Oversee the team's work and repeating tasks.", journey: true,
    steps: ["See what is done and overdue", "Find who needs help", "Manage every task in one list", "Set up work that repeats in Templates"] },
  { id: "users", page: "users", title: "Users", summary: "Everyone in the company.",
    steps: ["Search the employee directory", "Filter by branch or department", "Read a person's role, department and store"] },
  { id: "marketing", page: "marketing", title: "Marketing", summary: "Campaigns, activities and who does them.",
    steps: ["See every campaign and its dates", "Open a campaign", "Find your own marketing work", "See everything on the calendar"] },
  { id: "store_intelligence", page: "sales_recording", title: "Store Intelligence", summary: "Record customer conversations and learn from them.",
    steps: ["Start a conversation after the customer agrees", "Find past conversations", "Read the coaching"] },
  { id: "ask_kiara", page: "ask_kiara", title: "Ask Kiara", summary: "Ask about your work or how to use JewelOS.",
    steps: ["Open Kiara from the star button", "Ask in English, Hindi or Hinglish", "Read the answer and ask again"] },
  { id: "dropdowns", page: "dropdown_master", title: "Dropdown Master", summary: "The choices people pick from in forms.",
    steps: ["Choose a list", "Add an item or change one"] },
  { id: "access", page: "settings", permission: "permissions.manage", title: "Permissions and Developer Mode", summary: "Decide who can open and do what.",
    steps: ["Open Permission management", "See who has a permission and why", "Switch a section on or off for everyone"] },
  { id: "settings", page: "settings", title: "Settings and password", summary: "Your account, password and preferences.",
    steps: ["Check your account details", "Change your password", "Set your preferences"] },
] as const satisfies readonly TrainingLesson[];

export type TrainingLessonId = (typeof TRAINING_LESSONS)[number]["id"];

/** The lessons for one person. `opens` and `may` are the app's own section and permission checks. */
export function trainingLessonsFor(opens: (page: PageId) => boolean, may: (permission: PermissionKey) => boolean): readonly (TrainingLesson & { id: TrainingLessonId })[] {
  const lessons: readonly (TrainingLesson & { id: TrainingLessonId })[] = TRAINING_LESSONS;
  return lessons.filter((lesson) => (lesson.page === null || opens(lesson.page)) && (!lesson.permission || may(lesson.permission)));
}

/** Lessons whose title, summary or steps hold every word typed. */
export function searchTrainingLessons<T extends TrainingLesson>(lessons: readonly T[], query: string): readonly T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return lessons;
  return lessons.filter((lesson) => {
    const text = [lesson.title, lesson.summary, ...lesson.steps].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
