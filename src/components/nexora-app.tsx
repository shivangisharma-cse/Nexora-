import { useCallback, useEffect, useMemo, useState } from "react";
import { format, addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, isSameDay, isSameMonth, isToday, startOfMonth, startOfWeek, subMonths } from "date-fns";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import type { Tables } from "@/integrations/supabase/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  ArrowDownWideNarrow, ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronLeft, ChevronRight, Circle, Clock3, Command, Flame, Focus, GraduationCap, LayoutDashboard,
  ListTodo, LoaderCircle, LogOut, Menu, MoreHorizontal, Pencil, Plus, Search, Sparkles, Target,
  TimerReset, Trash2, TrendingUp, X,
} from "lucide-react";

type Task = Tables<"tasks">;
type Subject = Tables<"subjects">;
type FocusSession = Tables<"focus_sessions">;
type Section = "Overview" | "My tasks" | "Subjects" | "Calendar" | "Analytics" | "Focus timer";
type TaskDraft = { title: string; description: string; subject_id: string; due_date: string; priority: string; status: string };
const sections: { name: Section; icon: typeof LayoutDashboard }[] = [
  { name: "Overview", icon: LayoutDashboard }, { name: "My tasks", icon: ListTodo },
  { name: "Subjects", icon: BookOpen }, { name: "Calendar", icon: CalendarDays },
  { name: "Analytics", icon: TrendingUp }, { name: "Focus timer", icon: Focus },
];
const colorOptions = ["coral", "mint", "gold", "lilac", "sky", "rose"] as const;
const blankDraft: TaskDraft = { title: "", description: "", subject_id: "none", due_date: "", priority: "medium", status: "todo" };
const weekDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shortWeekDays = ["M", "T", "W", "T", "F", "S", "S"];
const todayKey = () => format(new Date(), "yyyy-MM-dd");
const isComplete = (task: Task) => task.status === "completed";
const colorClass = (color: string) => `subject-${color}`;

export function NexoraApp() {
  const [user, setUser] = useState<{ id: string; email?: string | undefined } | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [section, setSection] = useState<Section>("Overview");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [sessions, setSessions] = useState<FocusSession[]>([]);
  const [dataReady, setDataReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [subjectDialogOpen, setSubjectDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [draft, setDraft] = useState<TaskDraft>(blankDraft);
  const [subjectName, setSubjectName] = useState("");
  const [subjectColor, setSubjectColor] = useState<string>("coral");
  const [search, setSearch] = useState("");
  const [taskFilter, setTaskFilter] = useState("all");
  const [sortBy, setSortBy] = useState("due");
  const [filterSubject, setFilterSubject] = useState("all");
  const [calendarDate, setCalendarDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [calendarMode, setCalendarMode] = useState<"month" | "week">("month");
  const [timerMode, setTimerMode] = useState<"focus" | "short_break" | "long_break">("focus");
  const [timerRunning, setTimerRunning] = useState(false);
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [shortMinutes, setShortMinutes] = useState(5);
  const [longMinutes, setLongMinutes] = useState(15);
  const [remaining, setRemaining] = useState(25 * 60);
  const [focusCount, setFocusCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const acceptSession = async () => {
      const { data } = await supabase.auth.getUser();
      if (alive) { setUser(data.user ? { id: data.user.id, email: data.user.email } : null); setAuthReady(true); }
    };
    void acceptSession();
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") { setUser(null); setTasks([]); setSubjects([]); setSessions([]); setDataReady(false); return; }
      if (event === "SIGNED_IN" || event === "INITIAL_SESSION" || event === "USER_UPDATED") {
        if (session?.user) setUser({ id: session.user.id, email: session.user.email });
        setAuthReady(true);
      }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  const loadWorkspace = useCallback(async (userId: string) => {
    setDataReady(false);
    const [taskResult, subjectResult, sessionResult] = await Promise.all([
      supabase.from("tasks").select("*").eq("user_id", userId).order("due_date", { ascending: true, nullsFirst: false }),
      supabase.from("subjects").select("*").eq("user_id", userId).order("created_at"),
      supabase.from("focus_sessions").select("*").eq("user_id", userId).order("completed_at", { ascending: false }).limit(500),
    ]);
    const problem = taskResult.error ?? subjectResult.error ?? sessionResult.error;
    if (problem) toast.error("Your planner couldn’t load", { description: problem.message });
    setTasks(taskResult.data ?? []); setSubjects(subjectResult.data ?? []); setSessions(sessionResult.data ?? []); setDataReady(true);
  }, []);

  useEffect(() => { if (user) void loadWorkspace(user.id); }, [user, loadWorkspace]);

  const stats = useMemo(() => {
    const completed = tasks.filter(isComplete).length;
    const overdue = tasks.filter((task) => !isComplete(task) && task.due_date && task.due_date < todayKey()).length;
    return { total: tasks.length, completed, pending: tasks.length - completed, overdue, ratio: tasks.length ? Math.round((completed / tasks.length) * 100) : 0 };
  }, [tasks]);
  const upcomingTasks = useMemo(() => tasks.filter((task) => !isComplete(task) && task.due_date && task.due_date >= todayKey()).slice(0, 5), [tasks]);
  const todayTasks = useMemo(() => tasks.filter((task) => task.due_date === todayKey()).sort((a, b) => a.priority.localeCompare(b.priority)), [tasks]);
  const activeSubjectTasks = useMemo(() => tasks.filter((task) => !isComplete(task)), [tasks]);

  async function signInWithEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setAuthBusy(true);
    const result = authMode === "signin"
      ? await supabase.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword })
      : await supabase.auth.signUp({ email: authEmail.trim(), password: authPassword, options: { emailRedirectTo: window.location.origin } });
    setAuthBusy(false);
    if (result.error) { toast.error("Couldn’t continue", { description: result.error.message }); return; }
    if (authMode === "signup" && !result.data.session) toast.success("Check your inbox", { description: "Confirm your email to start using Nexora." });
    else if (authMode === "signup") toast.success("Your study space is ready");
  }

  async function signInSocial(provider: "google" | "lovable") {
    setAuthBusy(true);
    const result = await lovable.auth.signInWithOAuth(provider, { redirect_uri: window.location.origin });
    if (result.error) { setAuthBusy(false); toast.error("Sign-in didn’t work", { description: result.error.message }); return; }
    if (result.redirected) return;
    setAuthBusy(false);
  }

  async function signOut() {
    await supabase.auth.signOut();
    toast.success("You’re signed out");
  }

  function openNewTask(dueDate?: string) {
    setEditingTask(null); setDraft({ ...blankDraft, due_date: dueDate ?? "" }); setTaskDialogOpen(true);
  }
  function openEditTask(task: Task) {
    setEditingTask(task);
    setDraft({ title: task.title, description: task.description, subject_id: task.subject_id ?? "none", due_date: task.due_date ?? "", priority: task.priority, status: task.status });
    setTaskDialogOpen(true);
  }
  async function saveTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const values = { title: draft.title.trim(), description: draft.description.trim(), subject_id: draft.subject_id === "none" ? null : draft.subject_id, due_date: draft.due_date || null, priority: draft.priority, status: draft.status, updated_at: new Date().toISOString() };
    if (!values.title) { toast.error("Add a title to your task"); return; }
    const result = editingTask
      ? await supabase.from("tasks").update(values).eq("id", editingTask.id).eq("user_id", user.id).select().single()
      : await supabase.from("tasks").insert({ ...values, user_id: user.id }).select().single();
    if (result.error) { toast.error("Task couldn’t be saved", { description: result.error.message }); return; }
    setTasks((current) => editingTask ? current.map((task) => task.id === editingTask.id ? result.data : task) : [...current, result.data]);
    setTaskDialogOpen(false); toast.success(editingTask ? "Task updated" : "Task added");
  }
  async function toggleTask(task: Task) {
    const status = isComplete(task) ? "todo" : "completed";
    const { data, error } = await supabase.from("tasks").update({ status, updated_at: new Date().toISOString() }).eq("id", task.id).eq("user_id", user?.id ?? "").select().single();
    if (error) { toast.error("Task couldn’t be updated", { description: error.message }); return; }
    setTasks((current) => current.map((item) => item.id === data.id ? data : item));
  }
  async function deleteTask(task: Task) {
    const { error } = await supabase.from("tasks").delete().eq("id", task.id).eq("user_id", user?.id ?? "");
    if (error) { toast.error("Task couldn’t be deleted", { description: error.message }); return; }
    setTasks((current) => current.filter((item) => item.id !== task.id)); toast.success("Task removed");
  }
  async function saveSubject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !subjectName.trim()) return;
    const { data, error } = await supabase.from("subjects").insert({ user_id: user.id, name: subjectName.trim(), color: subjectColor }).select().single();
    if (error) { toast.error("Subject couldn’t be added", { description: error.message }); return; }
    setSubjects((current) => [...current, data]); setSubjectName(""); setSubjectDialogOpen(false); toast.success("Subject added");
  }
  async function removeSubject(subject: Subject) {
    const { error } = await supabase.from("subjects").delete().eq("id", subject.id).eq("user_id", user?.id ?? "");
    if (error) { toast.error("Subject couldn’t be removed", { description: error.message }); return; }
    setSubjects((current) => current.filter((item) => item.id !== subject.id));
    setTasks((current) => current.map((task) => task.subject_id === subject.id ? { ...task, subject_id: null } : task));
    toast.success("Subject removed");
  }

  const visibleTasks = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tasks.filter((task) => {
      const matchesSearch = !needle || `${task.title} ${task.description} ${subjects.find((s) => s.id === task.subject_id)?.name ?? ""}`.toLowerCase().includes(needle);
      const matchesFilter = taskFilter === "all" || (taskFilter === "pending" && !isComplete(task)) || task.status === taskFilter || (taskFilter === "overdue" && !isComplete(task) && Boolean(task.due_date && task.due_date < todayKey()));
      return matchesSearch && matchesFilter && (filterSubject === "all" || task.subject_id === filterSubject);
    }).sort((a, b) => sortBy === "priority" ? ["high", "medium", "low"].indexOf(a.priority) - ["high", "medium", "low"].indexOf(b.priority) : sortBy === "created" ? b.created_at.localeCompare(a.created_at) : (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  }, [tasks, subjects, search, taskFilter, filterSubject, sortBy]);

  async function completeFocusSession(mode: typeof timerMode, duration: number) {
    if (mode !== "focus" || !user) return;
    const { data, error } = await supabase.from("focus_sessions").insert({ user_id: user.id, mode, duration_minutes: duration }).select().single();
    if (error) { toast.error("Study session couldn’t be saved", { description: error.message }); return; }
    setSessions((current) => [data, ...current]); setFocusCount((count) => count + 1); toast.success("Focus session complete", { description: "Nicely done. Take a short break." });
  }
  function durationFor(mode: typeof timerMode) { return mode === "focus" ? focusMinutes : mode === "short_break" ? shortMinutes : longMinutes; }
  function changeTimerMode(mode: typeof timerMode) { setTimerRunning(false); setTimerMode(mode); setRemaining(durationFor(mode) * 60); }
  useEffect(() => {
    if (!timerRunning) return;
    const interval = window.setInterval(() => {
      setRemaining((value) => {
        if (value > 1) return value - 1;
        setTimerRunning(false);
        const completedMode = timerMode;
        const completedMinutes = durationFor(completedMode);
        void completeFocusSession(completedMode, completedMinutes);
        const nextMode = completedMode === "focus" ? (focusCount > 0 && (focusCount + 1) % 4 === 0 ? "long_break" : "short_break") : "focus";
        window.setTimeout(() => { setTimerMode(nextMode); setRemaining(durationFor(nextMode) * 60); }, 0);
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [timerRunning, timerMode, focusMinutes, shortMinutes, longMinutes, focusCount]);

  const todaySessions = sessions.filter((session) => session.mode === "focus" && session.completed_at.slice(0, 10) === todayKey());
  const todayFocusMinutes = todaySessions.reduce((total, session) => total + session.duration_minutes, 0);
  const weeklyFocus = weekDays.map((label, index) => {
    const date = addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), index);
    const minutes = sessions.filter((session) => session.mode === "focus" && isSameDay(new Date(session.completed_at), date)).reduce((total, session) => total + session.duration_minutes, 0);
    return { day: label, minutes, current: isToday(date) };
  });

  if (!authReady) return <div className="grid min-h-screen place-items-center bg-background"><LoaderCircle className="size-7 animate-spin text-primary" /></div>;
  if (!user) return <AuthScreen mode={authMode} setMode={setAuthMode} email={authEmail} setEmail={setAuthEmail} password={authPassword} setPassword={setAuthPassword} busy={authBusy} onSubmit={signInWithEmail} onSocial={signInSocial} />;

  const currentSection = section;
  const mainTitle = currentSection === "Overview" ? "Your study space" : currentSection;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen">
        <aside className={cn("fixed inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-sidebar-border bg-sidebar transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0", sidebarOpen ? "translate-x-0" : "-translate-x-full")}>
          <div className="flex h-[76px] items-center gap-3 border-b border-sidebar-border px-6">
            <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><GraduationCap className="size-5" /></div>
            <div><p className="font-display text-lg font-bold">nexora</p><p className="text-[11px] text-muted-foreground">YOUR STUDY SPACE</p></div>
            <Button variant="ghost" size="icon" aria-label="Close navigation" className="ml-auto lg:hidden" onClick={() => setSidebarOpen(false)}><X /></Button>
          </div>
          <div className="px-4 pt-7"><p className="mb-3 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Workspace</p>
            <nav className="space-y-1" aria-label="Main navigation">{sections.map(({ name, icon: Icon }) => <button key={name} onClick={() => { setSection(name); setSidebarOpen(false); }} className={cn("flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors", section === name ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground")}><Icon className="size-[18px]" /><span>{name}</span>{name === "My tasks" && tasks.filter((task) => !isComplete(task)).length > 0 && <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs">{tasks.filter((task) => !isComplete(task)).length}</span>}</button>)}</nav>
          </div>
          <div className="mt-9 px-4"><div className="mb-3 flex items-center justify-between px-3"><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Your subjects</p><Button variant="ghost" size="icon" aria-label="Add subject" className="size-7" onClick={() => setSubjectDialogOpen(true)}><Plus className="size-4" /></Button></div>
            <div className="space-y-1">{subjects.slice(0, 6).map((subject) => <button key={subject.id} onClick={() => { setFilterSubject(subject.id); setSection("My tasks"); }} className="flex h-9 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground"><span className={cn("size-2 rounded-full", `bg-${subject.color}`)} />{subject.name}<span className="ml-auto text-xs">{tasks.filter((task) => task.subject_id === subject.id && !isComplete(task)).length}</span></button>)}{subjects.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Your class list starts here.</p>}</div>
          </div>
          <div className="mt-auto px-4 pb-5"><div className="mb-4 rounded-xl border border-sidebar-border bg-background/65 p-4"><div className="mb-3 flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-primary" />A little progress</div><p className="text-xs leading-5 text-muted-foreground">{stats.ratio}% of your tasks are complete.</p><Progress value={stats.ratio} className="mt-3 h-1.5" /></div>
            <div className="flex items-center gap-3 border-t border-sidebar-border pt-4"><div className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">{user.email?.slice(0, 1).toUpperCase() ?? "S"}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">Student</p><p className="truncate text-xs text-muted-foreground">{user.email}</p></div><Button variant="ghost" size="icon" aria-label="Sign out" onClick={() => void signOut()}><LogOut className="size-4" /></Button></div>
          </div>
        </aside>
        {sidebarOpen && <button aria-label="Close navigation" className="fixed inset-0 z-20 bg-foreground/20 lg:hidden" onClick={() => setSidebarOpen(false)} />}

        <main className="min-w-0 flex-1">
          <header className="sticky top-0 z-10 flex h-[76px] items-center justify-between border-b border-border/80 bg-background/95 px-4 backdrop-blur-sm sm:px-8">
            <div className="flex items-center gap-3"><Button variant="ghost" size="icon" aria-label="Toggle navigation" className="lg:hidden" onClick={() => setSidebarOpen(true)}><Menu /></Button><div><p className="text-xs text-muted-foreground">{format(new Date(), "EEEE, MMMM d")}</p><h1 className="text-lg font-semibold sm:text-xl">{mainTitle}</h1></div></div>
            <div className="flex items-center gap-2"><div className="hidden items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground md:flex"><Command className="size-3.5" />Make today count</div><Button onClick={() => openNewTask()} className="gap-2"><Plus className="size-4" /><span className="hidden sm:inline">New task</span></Button></div>
          </header>
          {!dataReady ? <div className="grid min-h-[60vh] place-items-center"><LoaderCircle className="size-7 animate-spin text-primary" /></div> : <div className="mx-auto max-w-[1440px] px-4 py-7 sm:px-8 sm:py-9">
            {section === "Overview" && <Overview tasks={tasks} subjects={subjects} stats={stats} upcoming={upcomingTasks} todayTasks={todayTasks} todayFocusMinutes={todayFocusMinutes} weeklyFocus={weeklyFocus} onSection={setSection} onAdd={openNewTask} onToggle={toggleTask} onEdit={openEditTask} />}
            {section === "My tasks" && <TasksView tasks={visibleTasks} allCount={tasks.length} search={search} setSearch={setSearch} taskFilter={taskFilter} setTaskFilter={setTaskFilter} sortBy={sortBy} setSortBy={setSortBy} filterSubject={filterSubject} setFilterSubject={setFilterSubject} subjects={subjects} onAdd={() => openNewTask()} onToggle={toggleTask} onEdit={openEditTask} onDelete={deleteTask} />}
            {section === "Subjects" && <SubjectsView subjects={subjects} tasks={tasks} onAdd={() => setSubjectDialogOpen(true)} onOpen={(id) => { setFilterSubject(id); setSection("My tasks"); }} onDelete={removeSubject} />}
            {section === "Calendar" && <CalendarView tasks={tasks} subjects={subjects} date={calendarDate} setDate={setCalendarDate} selectedDate={selectedDate} setSelectedDate={setSelectedDate} mode={calendarMode} setMode={setCalendarMode} onAdd={openNewTask} onEdit={openEditTask} onToggle={toggleTask} />}
            {section === "Analytics" && <AnalyticsView tasks={tasks} subjects={subjects} stats={stats} sessions={sessions} weeklyFocus={weeklyFocus} />}
            {section === "Focus timer" && <FocusView mode={timerMode} setMode={changeTimerMode} running={timerRunning} setRunning={setTimerRunning} remaining={remaining} setRemaining={setRemaining} focusMinutes={focusMinutes} setFocusMinutes={setFocusMinutes} shortMinutes={shortMinutes} setShortMinutes={setShortMinutes} longMinutes={longMinutes} setLongMinutes={setLongMinutes} count={focusCount} sessions={todaySessions} minutesToday={todayFocusMinutes} />}
          </div>}
        </main>
      </div>
      <TaskDialog open={taskDialogOpen} setOpen={setTaskDialogOpen} editing={editingTask} draft={draft} setDraft={setDraft} subjects={subjects} onSubmit={saveTask} />
      <SubjectDialog open={subjectDialogOpen} setOpen={setSubjectDialogOpen} name={subjectName} setName={setSubjectName} color={subjectColor} setColor={setSubjectColor} onSubmit={saveSubject} />
    </div>
  );
}

function AuthScreen({ mode, setMode, email, setEmail, password, setPassword, busy, onSubmit, onSocial }: {
  mode: "signin" | "signup"; setMode: (mode: "signin" | "signup") => void; email: string; setEmail: (value: string) => void;
  password: string; setPassword: (value: string) => void; busy: boolean; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; onSocial: (provider: "google" | "lovable") => void;
}) {
  return <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1.05fr)_minmax(420px,0.95fr)]">
    <section className="relative hidden min-h-screen overflow-hidden bg-sidebar px-12 py-10 lg:flex lg:flex-col xl:px-20">
      <div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><GraduationCap className="size-6" /></div><span className="text-xl font-bold">nexora</span></div>
      <div className="relative z-10 my-auto max-w-xl py-16"><p className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary"><span className="size-1.5 rounded-full bg-primary" />A kinder way to keep up</p><h1 className="max-w-[560px] text-5xl font-semibold leading-[1.12] xl:text-6xl">Your semester,<br />a little more <span className="font-serif italic text-primary">together.</span></h1><p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">A clear place for the deadlines, classes, and small wins that make your semester yours.</p>
        <div className="mt-12 grid max-w-lg grid-cols-3 gap-3">{[{ icon: BookOpen, title: "Coursework", text: "in one place" }, { icon: CalendarDays, title: "Due dates", text: "in clear view" }, { icon: Focus, title: "Focus time", text: "that adds up" }].map(({ icon: Icon, title, text }) => <div key={title} className="border-t border-border pt-4"><Icon className="mb-3 size-4 text-primary" /><p className="text-sm font-medium">{title}</p><p className="text-xs text-muted-foreground">{text}</p></div>)}</div>
      </div><p className="text-xs text-muted-foreground">One thoughtful step at a time.</p>
      <div aria-hidden="true" className="pointer-events-none absolute -right-10 bottom-20 size-56 rounded-full border border-primary/10" />
    </section>
    <section className="flex min-h-screen items-center justify-center px-5 py-12 sm:px-10"><div className="w-full max-w-[390px]">
      <div className="mb-10 flex items-center gap-3 lg:hidden"><div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><GraduationCap className="size-5" /></div><span className="text-lg font-bold">nexora</span></div>
      <div className="mb-8"><p className="text-sm font-medium text-primary">A fresh start</p><h2 className="mt-2 text-3xl font-semibold">{mode === "signin" ? "Welcome back" : "Make space to focus"}</h2><p className="mt-2 text-sm text-muted-foreground">{mode === "signin" ? "Pick up right where your semester left off." : "Create your student account to get started."}</p></div>
      <form className="space-y-4" onSubmit={onSubmit}><div className="space-y-2"><Label htmlFor="student-email">Email address</Label><Input id="student-email" type="email" autoComplete="email" placeholder="you@college.edu" value={email} onChange={(event) => setEmail(event.target.value)} required /></div><div className="space-y-2"><div className="flex justify-between"><Label htmlFor="student-password">Password</Label><span className="text-xs text-muted-foreground">At least 6 characters</span></div><Input id="student-password" type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={6} placeholder="••••••••" value={password} onChange={(event) => setPassword(event.target.value)} required /></div><Button type="submit" disabled={busy} className="mt-2 h-11 w-full">{busy ? <LoaderCircle className="size-4 animate-spin" /> : mode === "signin" ? "Sign in" : "Create account"}<ArrowRight className="ml-auto size-4" /></Button></form>
      <div className="my-6 flex items-center gap-3"><div className="h-px flex-1 bg-border" /><span className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">or continue with</span><div className="h-px flex-1 bg-border" /></div>
      <div className="grid gap-3 sm:grid-cols-2"><Button type="button" variant="outline" disabled={busy} onClick={() => onSocial("google")} className="h-11 gap-2"><GoogleMark />Google</Button><Button type="button" variant="outline" disabled={busy} onClick={() => onSocial("lovable")} className="h-11 gap-2"><Sparkles className="size-4" />Lovable</Button></div>
      <p className="mt-8 text-center text-sm text-muted-foreground">{mode === "signin" ? "New to Nexora?" : "Already have a space?"} <button type="button" onClick={() => setMode(mode === "signin" ? "signup" : "signin")} className="font-semibold text-primary hover:underline">{mode === "signin" ? "Create an account" : "Sign in"}</button></p>
      <p className="mt-10 text-center text-[11px] leading-5 text-muted-foreground">Your study data stays private to your account.</p>
    </div></section>
  </div>;
}

function GoogleMark() { return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>; }

function SectionHeading({ eyebrow, title, note, action }: { eyebrow?: string; title: string; note?: string; action?: React.ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div>{eyebrow && <p className="mb-1 text-xs font-medium text-primary">{eyebrow}</p>}<h2 className="text-xl font-semibold sm:text-2xl">{title}</h2>{note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}</div>{action}</div>;
}

function Metric({ icon: Icon, label, value, detail, tone, progress }: { icon: typeof Target; label: string; value: string | number; detail: string; tone: string; progress?: number }) {
  return <div className="min-w-0 border-t border-border pt-4"><div className="flex items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{label}</p><span className={cn("grid size-9 place-items-center rounded-lg", tone)}><Icon className="size-[18px]" /></span></div><p className="mt-3 text-3xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p>{progress !== undefined && <Progress value={progress} className="mt-4 h-1.5" />}</div>;
}

function TaskRow({ task, subject, onToggle, onEdit, onDelete, dense = false }: { task: Task; subject?: Subject | undefined; onToggle: (task: Task) => void; onEdit: (task: Task) => void; onDelete?: (task: Task) => void; dense?: boolean }) {
  const overdue = Boolean(task.due_date && task.due_date < todayKey() && !isComplete(task));
  const priorityTone = task.priority === "high" ? "text-primary" : task.priority === "medium" ? "text-gold" : "text-muted-foreground";
  return <div className={cn("group flex items-start gap-3 border-b border-border/70 py-4 last:border-0", dense && "py-3")}>
    <Button variant="ghost" size="icon" aria-label={isComplete(task) ? `Mark ${task.title} to do` : `Complete ${task.title}`} onClick={() => onToggle(task)} className={cn("mt-0.5 size-5 shrink-0 rounded-full p-0", isComplete(task) ? "text-mint" : "text-muted-foreground hover:text-primary")}>{isComplete(task) ? <CheckCircle2 className="size-5" /> : <Circle className="size-[19px]" />}</Button>
    <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(task)}><p className={cn("truncate text-sm font-medium", isComplete(task) && "text-muted-foreground line-through")}>{task.title}</p><div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">{subject && <span className={cn("rounded-sm px-1.5 py-0.5 font-medium", colorClass(subject.color))}>{subject.name}</span>}{task.due_date && <span className={cn("inline-flex items-center gap-1", overdue && "font-medium text-destructive")}><CalendarDays className="size-3" />{overdue ? "Overdue · " : ""}{format(new Date(`${task.due_date}T12:00:00`), "MMM d")}</span>}{task.status === "in_progress" && <span className="text-sky">In progress</span>}</div></button>
    <div className="flex items-center gap-1.5"><span className={cn("text-[10px] font-semibold uppercase tracking-wide", priorityTone)}>{task.priority}</span><Button variant="ghost" size="icon" aria-label={`Edit ${task.title}`} className="size-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100" onClick={() => onEdit(task)}><Pencil className="size-3.5" /></Button>{onDelete && <Button variant="ghost" size="icon" aria-label={`Delete ${task.title}`} className="size-8 text-muted-foreground hover:text-destructive" onClick={() => onDelete(task)}><Trash2 className="size-3.5" /></Button>}</div>
  </div>;
}

function Overview({ tasks, subjects, stats, upcoming, todayTasks, todayFocusMinutes, weeklyFocus, onSection, onAdd, onToggle, onEdit }: {
  tasks: Task[]; subjects: Subject[]; stats: { total: number; completed: number; pending: number; overdue: number; ratio: number }; upcoming: Task[]; todayTasks: Task[]; todayFocusMinutes: number;
  weeklyFocus: { day: string; minutes: number; current: boolean }[]; onSection: (section: Section) => void; onAdd: (date?: string) => void; onToggle: (task: Task) => void; onEdit: (task: Task) => void;
}) {
  const firstName = "there";
  const completedThisWeek = tasks.filter((task) => task.status === "completed" && task.updated_at.slice(0, 10) >= format(addDays(new Date(), -6), "yyyy-MM-dd")).length;
  const weekTotal = tasks.filter((task) => task.updated_at.slice(0, 10) >= format(addDays(new Date(), -6), "yyyy-MM-dd")).length;
  return <div className="space-y-9">
    <section className="relative overflow-hidden rounded-xl bg-secondary px-6 py-7 sm:px-9 sm:py-9"><div className="relative z-10 max-w-xl"><p className="flex items-center gap-2 text-xs font-medium text-secondary-foreground"><span className="size-2 rounded-full bg-mint" />{format(new Date(), "EEEE · MMMM d")}</p><h2 className="mt-3 text-3xl font-semibold leading-tight sm:text-4xl">A good day to make<br className="hidden sm:block" /> a little progress.</h2><p className="mt-3 max-w-lg text-sm leading-6 text-muted-foreground">{stats.pending ? `You have ${stats.pending} things on your list. Start with one.` : "Your list is clear. Enjoy the breathing room."}</p><Button onClick={() => onAdd()} variant="default" className="mt-5 gap-2"><Plus className="size-4" />Add a task</Button></div><div className="pointer-events-none absolute -right-8 -top-16 hidden size-64 rounded-full border border-primary/10 sm:block"/><div className="pointer-events-none absolute -right-2 top-7 hidden size-40 rounded-full border border-primary/15 sm:block"/><div className="pointer-events-none absolute right-16 top-20 hidden size-16 rounded-full bg-primary/10 sm:block"/><div className="absolute bottom-0 right-0 h-1 w-1/3 bg-primary/60" /></section>
    <section className="grid grid-cols-2 gap-x-6 gap-y-6 xl:grid-cols-4"><Metric icon={ListTodo} label="All tasks" value={stats.total} detail={`${stats.completed} finished so far`} tone="bg-coral/15 text-coral" /><Metric icon={Clock3} label="In progress" value={stats.pending} detail="Still on your list" tone="bg-gold/20 text-gold" /><Metric icon={CheckCircle2} label="Completed" value={stats.completed} detail={stats.total ? `${stats.ratio}% of your tasks` : "First win is waiting"} tone="bg-mint/20 text-mint" progress={stats.ratio} /><Metric icon={Flame} label="Past due" value={stats.overdue} detail={stats.overdue ? "Ready for a fresh plan" : "You’re all caught up"} tone="bg-rose/15 text-rose" /></section>
    <div className="grid gap-9 xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.8fr)]">
      <section><SectionHeading eyebrow="One day at a time" title="Today’s plan" note={todayTasks.length ? `${todayTasks.length} item${todayTasks.length === 1 ? "" : "s"} on the calendar` : "A little room to choose what’s next"} action={<Button variant="ghost" size="sm" onClick={() => onSection("My tasks")} className="gap-1">All tasks <ArrowRight className="size-3.5" /></Button>} />
        <div>{todayTasks.length ? todayTasks.slice(0, 5).map((task) => <TaskRow key={task.id} task={task} subject={subjects.find((item) => item.id === task.subject_id)} onToggle={onToggle} onEdit={onEdit} dense />) : <EmptyLine icon={CalendarDays} title="Nothing due today" note="Add a task whenever something comes up." onAction={() => onAdd(todayKey())} />}</div>
      </section>
      <section><SectionHeading eyebrow="Coming up" title="Next deadlines" note="A quick look at what’s ahead" action={<Button variant="ghost" size="icon" aria-label="View calendar" onClick={() => onSection("Calendar")}><ArrowRight className="size-4" /></Button>} />
        {upcoming.length ? <div className="space-y-1">{upcoming.map((task, index) => <button key={task.id} onClick={() => onEdit(task)} className="flex w-full items-center gap-3 border-b border-border/70 py-3 text-left last:border-0"><span className={cn("grid size-10 shrink-0 place-items-center rounded-lg text-center", index === 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}><span className="text-[10px] uppercase">{format(new Date(`${task.due_date}T12:00:00`), "MMM")}</span><span className="-mt-1 text-sm font-semibold">{format(new Date(`${task.due_date}T12:00:00`), "d")}</span></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{task.title}</span><span className="mt-1 block text-xs text-muted-foreground">{subjects.find((item) => item.id === task.subject_id)?.name ?? "No subject"}</span></span><span className={cn("size-2 rounded-full", task.priority === "high" ? "bg-coral" : task.priority === "medium" ? "bg-gold" : "bg-mint")} /></button>)}</div> : <EmptyLine icon={Check} title="No upcoming deadlines" note="Make a plan when you’re ready." onAction={() => onAdd()} />}</section>
    </div>
    <div className="grid gap-9 border-t border-border pt-7 xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.8fr)]">
      <section><SectionHeading eyebrow="A week in focus" title="Study rhythm" note="Minutes of focused study this week" action={<Button variant="ghost" size="sm" onClick={() => onSection("Analytics")} className="gap-1">More insights <ArrowRight className="size-3.5" /></Button>} />
        <div className="h-48 w-full">{weeklyFocus.some((day) => day.minutes > 0) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={weeklyFocus} margin={{ top: 8, right: 4, bottom: 0, left: -20 }}><CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" /><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} /><Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--popover)" }} /><Bar dataKey="minutes" name="Focus minutes" radius={[5, 5, 0, 0]} maxBarSize={28}>{weeklyFocus.map((entry) => <Cell key={entry.day} fill={entry.current ? "var(--primary)" : "var(--color-mint)"} />)}</Bar></BarChart></ResponsiveContainer> : <div className="grid h-full place-items-center border-y border-dashed border-border text-sm text-muted-foreground">Your first focus session will show up here.</div>}</div>
      </section>
      <section className="border-t border-border pt-7 xl:border-0 xl:pt-0"><SectionHeading eyebrow="By subject" title="Coursework" note="A quick snapshot of each class" action={<Button variant="ghost" size="icon" aria-label="View subjects" onClick={() => onSection("Subjects")}><ArrowRight className="size-4" /></Button>} />
        {subjects.length ? <div className="space-y-4">{subjects.slice(0, 4).map((subject) => { const items = tasks.filter((task) => task.subject_id === subject.id); const done = items.filter(isComplete).length; const progress = items.length ? Math.round(done / items.length * 100) : 0; return <button key={subject.id} onClick={() => { onSection("My tasks"); }} className="block w-full text-left"><div className="mb-2 flex items-center justify-between gap-3"><span className="truncate text-sm font-medium">{subject.name}</span><span className="text-xs text-muted-foreground">{done}/{items.length}</span></div><Progress value={progress} className="h-1.5" /></button>; })}</div> : <EmptyLine icon={BookOpen} title="Add your first subject" note="Group tasks by class as you go." onAction={() => onSection("Subjects")} />}
      </section>
    </div>
  </div>;
}

function EmptyLine({ icon: Icon, title, note, onAction }: { icon: typeof Circle; title: string; note: string; onAction: () => void }) {
  return <div className="border-y border-dashed border-border py-8 text-center"><Icon className="mx-auto size-5 text-muted-foreground" /><p className="mt-2 text-sm font-medium">{title}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p><Button variant="link" size="sm" onClick={onAction} className="mt-1 h-auto p-0 text-xs">Add something</Button></div>;
}

function TasksView({ tasks, allCount, search, setSearch, taskFilter, setTaskFilter, sortBy, setSortBy, filterSubject, setFilterSubject, subjects, onAdd, onToggle, onEdit, onDelete }: {
  tasks: Task[]; allCount: number; search: string; setSearch: (value: string) => void; taskFilter: string; setTaskFilter: (value: string) => void; sortBy: string; setSortBy: (value: string) => void; filterSubject: string; setFilterSubject: (value: string) => void; subjects: Subject[]; onAdd: () => void; onToggle: (task: Task) => void; onEdit: (task: Task) => void; onDelete: (task: Task) => void;
}) {
  return <div><SectionHeading eyebrow="Your checklist" title="My tasks" note={`${tasks.length} shown · ${allCount} total`} action={<Button onClick={onAdd} className="gap-2"><Plus className="size-4" />Add task</Button>} />
    <div className="mb-6 flex flex-wrap gap-2"><div className="relative min-w-[200px] flex-1 sm:max-w-sm"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search tasks" placeholder="Search tasks or subjects" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" /></div><Select value={taskFilter} onValueChange={setTaskFilter}><SelectTrigger className="w-[145px]" aria-label="Filter tasks"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All tasks</SelectItem><SelectItem value="pending">To do</SelectItem><SelectItem value="in_progress">In progress</SelectItem><SelectItem value="completed">Completed</SelectItem><SelectItem value="overdue">Overdue</SelectItem></SelectContent></Select><Select value={filterSubject} onValueChange={setFilterSubject}><SelectTrigger className="w-[150px]" aria-label="Filter by subject"><SelectValue placeholder="All subjects" /></SelectTrigger><SelectContent><SelectItem value="all">All subjects</SelectItem>{subjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.name}</SelectItem>)}</SelectContent></Select><Select value={sortBy} onValueChange={setSortBy}><SelectTrigger className="w-[145px]" aria-label="Sort tasks"><ArrowDownWideNarrow className="mr-2 size-4 text-muted-foreground" /><SelectValue /></SelectTrigger><SelectContent><SelectItem value="due">Due date</SelectItem><SelectItem value="priority">Priority</SelectItem><SelectItem value="created">Recently added</SelectItem></SelectContent></Select></div>
    {tasks.length ? <div className="divide-y divide-border border-y border-border">{tasks.map((task) => <TaskRow key={task.id} task={task} subject={subjects.find((item) => item.id === task.subject_id)} onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} />)}</div> : <div className="border-y border-dashed border-border py-16 text-center"><ListTodo className="mx-auto size-7 text-muted-foreground" /><h3 className="mt-3 font-medium">{allCount ? "No tasks match these filters" : "A clean slate"}</h3><p className="mt-1 text-sm text-muted-foreground">{allCount ? "Try a different search or filter." : "Add your first task to get started."}</p>{!allCount && <Button onClick={onAdd} className="mt-4 gap-2"><Plus className="size-4" />Create task</Button>}</div>}
  </div>;
}

function SubjectsView({ subjects, tasks, onAdd, onOpen, onDelete }: { subjects: Subject[]; tasks: Task[]; onAdd: () => void; onOpen: (id: string) => void; onDelete: (subject: Subject) => void }) {
  return <div><SectionHeading eyebrow="The classes you’re taking" title="Subjects" note="Keep assignments together by course." action={<Button onClick={onAdd} className="gap-2"><Plus className="size-4" />Add subject</Button>} />
    {subjects.length ? <div className="grid gap-x-9 sm:grid-cols-2">{subjects.map((subject) => { const items = tasks.filter((task) => task.subject_id === subject.id); const done = items.filter(isComplete).length; const percent = items.length ? Math.round(done / items.length * 100) : 0; return <article key={subject.id} className="border-t border-border py-6"><div className="flex items-start gap-4"><span className={cn("mt-1 size-3 shrink-0 rounded-full", `bg-${subject.color}`)} /><div className="min-w-0 flex-1"><h3 className="font-semibold">{subject.name}</h3><p className="mt-1 text-xs text-muted-foreground">{items.length} task{items.length === 1 ? "" : "s"} · {done} complete</p></div><Button variant="ghost" size="icon" aria-label={`Remove ${subject.name}`} onClick={() => onDelete(subject)}><Trash2 className="size-4 text-muted-foreground" /></Button></div><Progress value={percent} className="mt-5 h-1.5" /><div className="mt-4 flex items-center justify-between"><span className="text-xs text-muted-foreground">{percent}% finished</span><Button variant="ghost" size="sm" onClick={() => onOpen(subject.id)} className="gap-1">Open tasks <ArrowRight className="size-3.5" /></Button></div></article>; })}</div> : <div className="border-y border-dashed border-border py-16 text-center"><BookOpen className="mx-auto size-7 text-muted-foreground" /><h3 className="mt-3 font-medium">Your class list starts here</h3><p className="mt-1 text-sm text-muted-foreground">Create a subject, then assign tasks to it.</p><Button onClick={onAdd} className="mt-4 gap-2"><Plus className="size-4" />Add your first subject</Button></div>}
  </div>;
}

function CalendarView({ tasks, subjects, date, setDate, selectedDate, setSelectedDate, mode, setMode, onAdd, onEdit, onToggle }: {
  tasks: Task[]; subjects: Subject[]; date: Date; setDate: (date: Date) => void; selectedDate: Date; setSelectedDate: (date: Date) => void; mode: "month" | "week"; setMode: (mode: "month" | "week") => void; onAdd: (date?: string) => void; onEdit: (task: Task) => void; onToggle: (task: Task) => void;
}) {
  const start = mode === "month" ? startOfWeek(startOfMonth(date), { weekStartsOn: 1 }) : startOfWeek(date, { weekStartsOn: 1 });
  const end = mode === "month" ? endOfWeek(endOfMonth(date), { weekStartsOn: 1 }) : endOfWeek(date, { weekStartsOn: 1 });
  const days = eachDayOfInterval({ start, end });
  const selectedTasks = tasks.filter((task) => task.due_date === format(selectedDate, "yyyy-MM-dd"));
  return <div><SectionHeading eyebrow="Deadlines at a glance" title="Calendar" note="Select a date to see what’s due." action={<div className="flex rounded-md border border-border p-0.5"><Button size="sm" variant={mode === "month" ? "secondary" : "ghost"} onClick={() => setMode("month")}>Month</Button><Button size="sm" variant={mode === "week" ? "secondary" : "ghost"} onClick={() => setMode("week")}>Week</Button></div>} />
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(260px,0.7fr)]"><section><div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><Button variant="ghost" size="icon" aria-label="Previous period" onClick={() => setDate(mode === "month" ? subMonths(date, 1) : addDays(date, -7))}><ChevronLeft className="size-4" /></Button><h3 className="min-w-[150px] text-center text-sm font-semibold">{format(date, mode === "month" ? "MMMM yyyy" : "MMM d, yyyy")}</h3><Button variant="ghost" size="icon" aria-label="Next period" onClick={() => setDate(mode === "month" ? addMonths(date, 1) : addDays(date, 7))}><ChevronRight className="size-4" /></Button></div><Button variant="outline" size="sm" onClick={() => { setDate(new Date()); setSelectedDate(new Date()); }}>Today</Button></div>
      <div className="grid grid-cols-7 border-b border-border pb-2">{weekDays.map((day) => <div key={day} className="py-2 text-center text-[11px] font-medium text-muted-foreground">{day}</div>)}</div><div className="grid grid-cols-7">{days.map((day) => { const dayTasks = tasks.filter((task) => task.due_date === format(day, "yyyy-MM-dd")); const selected = isSameDay(day, selectedDate); return <button key={day.toISOString()} onClick={() => { setSelectedDate(day); if (mode === "week") setDate(day); }} className={cn("min-h-[76px] border-b border-r border-border/60 p-1.5 text-left transition-colors sm:min-h-[100px] sm:p-2", !isSameMonth(day, date) && mode === "month" && "opacity-40", selected && "bg-primary/5", isToday(day) && "bg-secondary/50")}><span className={cn("grid size-7 place-items-center rounded-full text-xs", isToday(day) && "bg-primary font-semibold text-primary-foreground", selected && !isToday(day) && "border border-primary text-primary")}>{format(day, "d")}</span><div className="mt-1 space-y-1">{dayTasks.slice(0, 2).map((task) => { const subject = subjects.find((item) => item.id === task.subject_id); return <span key={task.id} className={cn("block truncate rounded-sm px-1 py-0.5 text-[9px] leading-4 sm:text-[10px]", subject ? colorClass(subject.color) : "bg-muted text-muted-foreground", isComplete(task) && "opacity-50 line-through")}>{task.title}</span>; })}{dayTasks.length > 2 && <span className="px-1 text-[9px] text-muted-foreground">+{dayTasks.length - 2} more</span>}</div></button>; })}</div>
    </section><aside className="border-t border-border pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0"><p className="text-xs font-medium text-primary">{format(selectedDate, "EEEE, MMMM d")}</p><div className="mt-1 flex items-center justify-between gap-2"><h3 className="text-lg font-semibold">Day plan</h3><Button variant="ghost" size="icon" aria-label="Add task on selected day" onClick={() => onAdd(format(selectedDate, "yyyy-MM-dd"))}><Plus className="size-4" /></Button></div>
      {selectedTasks.length ? <div className="mt-2">{selectedTasks.map((task) => <TaskRow key={task.id} task={task} subject={subjects.find((subject) => subject.id === task.subject_id)} onToggle={onToggle} onEdit={onEdit} dense />)}</div> : <div className="mt-6 border-y border-dashed border-border py-8 text-center"><CalendarDays className="mx-auto size-5 text-muted-foreground" /><p className="mt-2 text-sm font-medium">An open day</p><p className="mt-1 text-xs text-muted-foreground">No due dates on this day.</p><Button variant="link" size="sm" className="mt-1 h-auto p-0 text-xs" onClick={() => onAdd(format(selectedDate, "yyyy-MM-dd"))}>Add a task for this date</Button></div>}
      <div className="mt-7 border-t border-border pt-5"><p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">Priority key</p><div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">{[["bg-coral", "High"], ["bg-gold", "Medium"], ["bg-mint", "Low"]].map(([dot, label]) => <span key={label} className="flex items-center gap-2"><span className={cn("size-2 rounded-full", dot)} />{label}</span>)}</div></div>
    </aside></div>
  </div>;
}

function AnalyticsView({ tasks, subjects, stats, sessions, weeklyFocus }: { tasks: Task[]; subjects: Subject[]; stats: { total: number; completed: number; pending: number; overdue: number; ratio: number }; sessions: FocusSession[]; weeklyFocus: { day: string; minutes: number; current: boolean }[] }) {
  const completionData = [{ name: "Completed", value: stats.completed, fill: "var(--color-mint)" }, { name: "To do", value: tasks.filter((task) => task.status === "todo").length, fill: "var(--color-gold)" }, { name: "In progress", value: tasks.filter((task) => task.status === "in_progress").length, fill: "var(--color-sky)" }];
  const subjectData = subjects.map((subject) => { const assigned = tasks.filter((task) => task.subject_id === subject.id); return { name: subject.name, complete: assigned.filter(isComplete).length, remaining: assigned.filter((task) => !isComplete(task)).length, color: `var(--color-${subject.color})` }; });
  const periodStart = format(addDays(new Date(), -6), "yyyy-MM-dd");
  const weeklyTasks = weekDays.map((day, index) => { const date = addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), index); const key = format(date, "yyyy-MM-dd"); return { day, completed: tasks.filter((task) => task.status === "completed" && task.updated_at.slice(0, 10) === key).length, due: tasks.filter((task) => task.due_date === key).length }; });
  const averageFocus = Math.round(weeklyFocus.reduce((sum, day) => sum + day.minutes, 0) / 7);
  return <div><SectionHeading eyebrow="Your real activity" title="Progress & patterns" note="A picture of your work, based on your own planner." />
    <div className="grid grid-cols-2 gap-x-7 gap-y-5 border-y border-border py-5 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Tasks completed</p><p className="mt-1 text-2xl font-semibold">{stats.completed}<span className="text-sm font-normal text-muted-foreground"> / {stats.total}</span></p></div><div><p className="text-xs text-muted-foreground">Completion rate</p><p className="mt-1 text-2xl font-semibold">{stats.ratio}%</p></div><div><p className="text-xs text-muted-foreground">Focus this week</p><p className="mt-1 text-2xl font-semibold">{Math.round(weeklyFocus.reduce((sum, day) => sum + day.minutes, 0) / 60)}<span className="text-sm font-normal text-muted-foreground"> hr</span></p></div><div><p className="text-xs text-muted-foreground">Daily focus average</p><p className="mt-1 text-2xl font-semibold">{averageFocus}<span className="text-sm font-normal text-muted-foreground"> min</span></p></div></div>
    <div className="grid gap-9 py-8 lg:grid-cols-2"><section><SectionHeading eyebrow="Task status" title="What’s on your plate" note="Completed, in progress, and to-do tasks" /><div className="h-56">{stats.total ? <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={completionData} dataKey="value" nameKey="name" innerRadius={63} outerRadius={88} paddingAngle={3} stroke="none">{completionData.map((item) => <Cell key={item.name} fill={item.fill} />)}</Pie><Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--popover)" }} /><text x="50%" y="47%" textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-2xl font-semibold">{stats.ratio}%</text><text x="50%" y="58%" textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground text-[10px]">complete</text></PieChart></ResponsiveContainer> : <ChartEmpty note="Add tasks to see your progress." />}</div><div className="mt-2 flex flex-wrap justify-center gap-4">{completionData.map((item) => <span key={item.name} className="flex items-center gap-2 text-xs text-muted-foreground"><span className="size-2 rounded-full" style={{ backgroundColor: item.fill }} />{item.name} · {item.value}</span>)}</div></section>
      <section><SectionHeading eyebrow="Daily activity" title="This week" note="Tasks completed and due by day" /><div className="h-56">{tasks.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={weeklyTasks} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}><CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" /><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} /><YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--popover)" }} /><Bar dataKey="completed" name="Completed" fill="var(--color-mint)" radius={[4, 4, 0, 0]} /><Bar dataKey="due" name="Due" fill="var(--color-gold)" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer> : <ChartEmpty note="Your daily activity will appear here." />}</div></section></div>
    <section className="border-t border-border pt-7"><SectionHeading eyebrow="Coursework balance" title="Progress by subject" note="Finished work compared with your remaining tasks" />{subjectData.length ? <div className="space-y-5">{subjectData.map((subject) => { const total = subject.complete + subject.remaining; const percent = total ? Math.round(subject.complete / total * 100) : 0; return <div key={subject.name}><div className="mb-2 flex items-center justify-between gap-4"><span className="text-sm font-medium">{subject.name}</span><span className="text-xs text-muted-foreground">{subject.complete} of {total} · {percent}%</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%`, backgroundColor: subject.color }} /></div></div>; })}</div> : <ChartEmpty note="Create a subject and assign tasks to see your coursework progress." />}</section>
    <section className="mt-8 border-t border-border pt-7"><SectionHeading eyebrow="Time spent well" title="Focus sessions" note={`${sessions.filter((session) => session.mode === "focus" && session.completed_at.slice(0, 10) >= periodStart).length} completed in the last 7 days`} /><div className="h-44">{weeklyFocus.some((day) => day.minutes > 0) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={weeklyFocus} margin={{ top: 8, right: 4, bottom: 0, left: -20 }}><CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" /><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} /><Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--popover)" }} /><Bar dataKey="minutes" name="Minutes focused" fill="var(--color-sky)" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer> : <ChartEmpty note="Complete a focus session to start your timeline." />}</div></section>
  </div>;
}

function ChartEmpty({ note }: { note: string }) { return <div className="grid h-full place-items-center border-y border-dashed border-border text-center"><div><TrendingUp className="mx-auto size-5 text-muted-foreground" /><p className="mt-2 text-sm text-muted-foreground">{note}</p></div></div>; }

function FocusView({ mode, setMode, running, setRunning, remaining, setRemaining, focusMinutes, setFocusMinutes, shortMinutes, setShortMinutes, longMinutes, setLongMinutes, count, sessions, minutesToday }: {
  mode: "focus" | "short_break" | "long_break"; setMode: (mode: "focus" | "short_break" | "long_break") => void; running: boolean; setRunning: (running: boolean) => void; remaining: number; setRemaining: (remaining: number) => void; focusMinutes: number; setFocusMinutes: (value: number) => void; shortMinutes: number; setShortMinutes: (value: number) => void; longMinutes: number; setLongMinutes: (value: number) => void; count: number; sessions: FocusSession[]; minutesToday: number;
}) {
  const current = mode === "focus" ? focusMinutes : mode === "short_break" ? shortMinutes : longMinutes;
  const progress = current ? ((current * 60 - remaining) / (current * 60)) * 100 : 0;
  const modeLabel = mode === "focus" ? "Focus time" : mode === "short_break" ? "Short break" : "Long break";
  const formatted = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
  function updateDuration(setter: (value: number) => void, value: string, targetMode: typeof mode) { const next = Math.max(1, Math.min(180, Number(value) || 1)); setter(next); if (mode === targetMode && !running) setRemaining(next * 60); }
  return <div className="mx-auto max-w-[1050px]"><SectionHeading eyebrow="A quiet moment for your work" title="Focus timer" note="Settle in, one session at a time." />
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.75fr)]"><section className="flex flex-col items-center border-y border-border py-8 sm:py-10"><div className="flex flex-wrap justify-center gap-1 rounded-lg bg-muted p-1">{([["focus", "Focus"], ["short_break", "Short break"], ["long_break", "Long break"]] as const).map(([key, label]) => <Button key={key} size="sm" variant={mode === key ? "default" : "ghost"} onClick={() => setMode(key)}>{label}</Button>)}</div>
      <div className="relative my-8 grid size-60 place-items-center sm:size-72"><svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 288 288" aria-hidden="true"><circle cx="144" cy="144" r="132" fill="none" stroke="var(--border)" strokeWidth="2"/><circle cx="144" cy="144" r="132" fill="none" stroke="var(--primary)" strokeWidth="3" strokeDasharray={`${Math.PI * 264}`} strokeDashoffset={`${Math.PI * 264 * (1 - progress / 100)}`} strokeLinecap="round" className="transition-[stroke-dashoffset] duration-500"/></svg><div className="text-center"><p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{modeLabel}</p><p className="mt-2 text-6xl font-medium tabular-nums sm:text-7xl">{formatted}</p><p className="mt-3 text-xs text-muted-foreground">{running ? "Stay with this moment." : "Ready when you are."}</p></div></div>
      <div className="flex items-center gap-3"><Button className="min-w-[132px] gap-2" size="lg" onClick={() => setRunning(!running)}>{running ? <><Circle className="size-4 fill-current" />Pause</> : <><ArrowRight className="size-4" />Start session</>}</Button><Button variant="outline" size="icon" aria-label="Reset timer" className="size-11" onClick={() => { setRunning(false); setRemaining(current * 60); }}><TimerReset className="size-4" /></Button></div>
    </section><aside className="space-y-8"><section><SectionHeading eyebrow="Your settings" title="Session lengths" note="Adjust each block to suit your day." />{[["Focus", focusMinutes, setFocusMinutes, "focus"], ["Short break", shortMinutes, setShortMinutes, "short_break"], ["Long break", longMinutes, setLongMinutes, "long_break"]].map(([label, value, setter, key]) => <div key={String(key)} className="flex items-center justify-between border-b border-border py-3"><Label htmlFor={`duration-${key}`} className="text-sm">{String(label)}</Label><div className="flex items-center gap-2"><Input id={`duration-${key}`} aria-label={`${String(label)} minutes`} type="number" min={1} max={180} disabled={running} value={Number(value)} onChange={(event) => updateDuration(setter as (value: number) => void, event.target.value, key as typeof mode)} className="h-9 w-[76px] text-center tabular-nums"/><span className="text-xs text-muted-foreground">min</span></div></div>)}</section>
      <section className="border-t border-border pt-6"><SectionHeading eyebrow="A steady habit" title="Today in focus" /><div className="grid grid-cols-3 gap-3"><div className="border-t border-border pt-3"><p className="text-2xl font-semibold">{count}</p><p className="text-[11px] text-muted-foreground">Sessions</p></div><div className="border-t border-border pt-3"><p className="text-2xl font-semibold">{minutesToday}</p><p className="text-[11px] text-muted-foreground">Minutes</p></div><div className="border-t border-border pt-3"><p className="text-2xl font-semibold">{sessions.length ? Math.max(count, sessions.length) : count}</p><p className="text-[11px] text-muted-foreground">Today</p></div></div><div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground"><Flame className="size-4 text-primary" />{count ? `${count} focus ${count === 1 ? "session" : "sessions"} completed this visit` : "Your completed sessions will show up here."}</div></section>
    </aside></div>
  </div>;
}

function TaskDialog({ open, setOpen, editing, draft, setDraft, subjects, onSubmit }: { open: boolean; setOpen: (open: boolean) => void; editing: Task | null; draft: TaskDraft; setDraft: (draft: TaskDraft) => void; subjects: Subject[]; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void }) {
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[500px]"><DialogHeader><DialogTitle>{editing ? "Edit task" : "Add a task"}</DialogTitle><DialogDescription>{editing ? "Make a change to this item on your list." : "Give your next step a name and a place in your week."}</DialogDescription></DialogHeader>
    <form onSubmit={onSubmit} className="space-y-4"><div className="space-y-2"><Label htmlFor="task-title">Task title</Label><Input id="task-title" autoFocus maxLength={160} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="e.g. Read chapter four" required /></div><div className="space-y-2"><Label htmlFor="task-description">Description <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="task-description" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="Add a few helpful details" rows={3} /></div>
      <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="task-subject">Subject</Label><Select value={draft.subject_id} onValueChange={(value) => setDraft({ ...draft, subject_id: value })}><SelectTrigger id="task-subject"><SelectValue placeholder="Choose subject" /></SelectTrigger><SelectContent><SelectItem value="none">No subject</SelectItem>{subjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.name}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="task-due">Due date</Label><Input id="task-due" type="date" value={draft.due_date} onChange={(event) => setDraft({ ...draft, due_date: event.target.value })} /></div><div className="space-y-2"><Label htmlFor="task-priority">Priority</Label><Select value={draft.priority} onValueChange={(value) => setDraft({ ...draft, priority: value })}><SelectTrigger id="task-priority"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="high">High</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="low">Low</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label htmlFor="task-status">Status</Label><Select value={draft.status} onValueChange={(value) => setDraft({ ...draft, status: value })}><SelectTrigger id="task-status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todo">To do</SelectItem><SelectItem value="in_progress">In progress</SelectItem><SelectItem value="completed">Completed</SelectItem></SelectContent></Select></div></div>
      <DialogFooter className="pt-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit">{editing ? "Save changes" : "Create task"}</Button></DialogFooter></form>
  </DialogContent></Dialog>;
}

function SubjectDialog({ open, setOpen, name, setName, color, setColor, onSubmit }: { open: boolean; setOpen: (open: boolean) => void; name: string; setName: (name: string) => void; color: string; setColor: (color: string) => void; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void }) {
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent className="sm:max-w-[400px]"><DialogHeader><DialogTitle>Add a subject</DialogTitle><DialogDescription>Make a space for a class or course.</DialogDescription></DialogHeader><form onSubmit={onSubmit} className="space-y-5"><div className="space-y-2"><Label htmlFor="subject-name">Subject name</Label><Input id="subject-name" maxLength={80} autoFocus placeholder="e.g. Biology 101" value={name} onChange={(event) => setName(event.target.value)} required /></div><fieldset><legend className="mb-2 text-sm font-medium">Choose a color</legend><div className="flex gap-3">{colorOptions.map((item) => <button key={item} type="button" aria-label={`${item} color`} aria-pressed={color === item} onClick={() => setColor(item)} className={cn("grid size-8 place-items-center rounded-full transition-transform hover:scale-110", `bg-${item}`, color === item && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}>{color === item && <Check className="size-4 text-foreground" />}</button>)}</div></fieldset><DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit">Add subject</Button></DialogFooter></form></DialogContent></Dialog>;
}