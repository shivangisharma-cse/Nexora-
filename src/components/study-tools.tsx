import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  AlarmClock, ArrowRight, BookOpenCheck, BrainCircuit, CalendarDays, Check, CheckCircle2,
  CircleAlert, Download, FileText, FileUp, FolderOpen, LoaderCircle, MessageCircle,
  Pencil, Plus, Search, Sparkles, Trash2, Upload, X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { answerStudyPdfQuestion, analyzeStudyPdf } from "@/lib/study-ai.functions";
import { MAX_STUDY_TEXT_CHARS, studyQuestionSchema, studyQuizQuestionSchema } from "@/lib/study-ai.schema";
import { extractPdfText } from "@/lib/pdf-text";
import { findDeadlineConflicts, getUpcomingWorkload, getUrgentTasks, sortRecommendedTasks } from "@/lib/study-planning";
import { getPdfUploadError, MAX_PDF_SIZE_BYTES } from "@/lib/study-file-validation";

type StudyFile = Tables<"study_files">;
type StudyTask = Tables<"tasks">;
type Subject = Tables<"subjects">;
type WorkspaceView = "reader" | "organizer";

type StudyWorkspaceProps = {
  view: WorkspaceView;
  userId: string;
  files: StudyFile[];
  subjects: Subject[];
  activeFileId: string | null;
  onActiveFileChange: (id: string) => void;
  onFileSaved: (file: StudyFile) => void;
  onFileRemoved: (id: string) => void;
  onOpenReader: (id: string) => void;
  onReviewSuggestedTask: (file: StudyFile) => void;
};

const categoryOptions = [
  ["assignment", "Assignments"], ["project", "Projects"], ["exam", "Exams"],
  ["notes", "Notes"], ["certificate", "Certificates"], ["study_material", "Study materials"],
  ["other", "Other"],
] as const;

function categoryName(category: string): string {
  return categoryOptions.find(([value]) => value === category)?.[1] ?? "Study materials";
}

function sectionTitle(title: string, note: string, icon: typeof FileText) {
  const Icon = icon;
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div><p className="mb-1 flex items-center gap-2 text-xs font-medium text-primary"><Icon className="size-3.5" />NEXORA STUDY TOOLS</p><h2 className="text-xl font-semibold sm:text-2xl">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{note}</p></div>
  </div>;
}

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function dateLabel(date: string): string {
  return format(new Date(`${date}T12:00:00`), "EEE, MMM d");
}

function fileSizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileStatusLabel(status: string): string {
  if (status === "ready") return "AI notes ready";
  if (status === "processing") return "Analyzing";
  if (status === "failed") return "Analysis paused";
  if (status === "needs_text") return "No selectable text";
  return "Waiting for analysis";
}

function fileStatusClass(status: string): string {
  if (status === "ready") return "bg-mint/15 text-mint";
  if (status === "processing") return "bg-sky/15 text-sky";
  if (status === "failed" || status === "needs_text") return "bg-destructive/10 text-destructive";
  return "bg-muted text-muted-foreground";
}

function sanitizeStorageName(name: string): string {
  return name.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 120) || "study-file.pdf";
}

export function StudyWorkspace(props: StudyWorkspaceProps) {
  const {
    view, userId, files, subjects, activeFileId, onActiveFileChange, onFileSaved,
    onFileRemoved, onOpenReader, onReviewSuggestedTask,
  } = props;
  const analyzePdf = useServerFn(analyzeStudyPdf);
  const answerQuestion = useServerFn(answerStudyPdfQuestion);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadSubject, setUploadSubject] = useState("none");
  const [uploadSemester, setUploadSemester] = useState("");
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [editingFile, setEditingFile] = useState<StudyFile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudyFile | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editCategory, setEditCategory] = useState("study_material");
  const [editSubject, setEditSubject] = useState("none");
  const [editSemester, setEditSemester] = useState("");
  const [editTags, setEditTags] = useState("");
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [documentText, setDocumentText] = useState("");
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [chatTurns, setChatTurns] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [questionDraft, setQuestionDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizChecked, setQuizChecked] = useState(false);

  const activeFile = files.find((file) => file.id === activeFileId) ?? files.at(0) ?? null;
  const visibleFiles = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return files.filter((file) => {
      const subject = subjects.find((item) => item.id === file.subject_id)?.name ?? "";
      const searchable = `${file.display_name} ${file.original_name} ${file.category} ${file.semester} ${file.tags.join(" ")} ${subject}`.toLowerCase();
      return (!needle || searchable.includes(needle))
        && (categoryFilter === "all" || file.category === categoryFilter)
        && (subjectFilter === "all" || file.subject_id === subjectFilter);
    }).sort((left, right) => right.created_at.localeCompare(left.created_at));
  }, [files, subjects, search, categoryFilter, subjectFilter]);

  const keyPoints = activeFile ? (Array.isArray(activeFile.key_points) ? activeFile.key_points.filter((item): item is string => typeof item === "string") : []) : [];
  const questions = activeFile ? studyQuestionSchema.array().safeParse(activeFile.key_questions).data ?? [] : [];
  const quiz = activeFile ? studyQuizQuestionSchema.array().safeParse(activeFile.quiz).data ?? [] : [];

  useEffect(() => {
    if (!activeFile) {
      setDocumentText("");
      setPreviewUrl(null);
      setReaderError("");
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setReaderLoading(true);
    setReaderError("");
    setDocumentText("");
    setPreviewUrl(null);
    setChatTurns([]);
    setQuestionDraft("");
    setQuizAnswers({});
    setQuizChecked(false);
    const storagePath = activeFile.storage_path;

    async function loadPrivatePdf() {
      const { data, error } = await supabase.storage.from("student-pdfs").download(storagePath);
      if (error || !data) throw new Error("This private PDF could not be opened.");
      objectUrl = URL.createObjectURL(data);
      if (cancelled) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
        return;
      }
      setPreviewUrl(objectUrl);
      const extracted = await extractPdfText(data);
      if (cancelled) return;
      setDocumentText(extracted.text);
      if (!extracted.text.trim()) setReaderError("This PDF has no selectable text. It is saved in your library, but scanned pages cannot be analyzed yet.");
    }

    void loadPrivatePdf()
      .catch(() => {
        if (!cancelled) setReaderError("This PDF could not be read. You can still manage or download it from your library.");
      })
      .finally(() => {
        if (!cancelled) setReaderLoading(false);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeFile?.id]);

  async function runAnalysis(fileId: string, fileName: string, text: string) {
    const { data: processing, error: processingError } = await supabase
      .from("study_files")
      .update({ analysis_status: "processing", updated_at: new Date().toISOString() })
      .eq("id", fileId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (processingError) throw processingError;
    onFileSaved(processing);
    setAnalysisBusy(true);
    try {
      const analysis = await analyzePdf({ data: { fileName, documentText: text.slice(0, MAX_STUDY_TEXT_CHARS) } });
      const { data: saved, error: saveError } = await supabase
        .from("study_files")
        .update({
          analysis_status: "ready",
          category: analysis.category,
          display_name: analysis.displayName,
          summary: analysis.summary,
          notes: analysis.keyPoints.join("\n"),
          key_points: analysis.keyPoints,
          key_questions: analysis.questions.map((item) => ({ question: item.question, answer: item.answer })),
          quiz: analysis.quiz.map((item) => ({ question: item.question, options: item.options, answerIndex: item.answerIndex, explanation: item.explanation })),
          tags: analysis.tags,
          suggested_task_title: analysis.suggestedTaskTitle,
          detected_due_date: analysis.detectedDueDate,
          updated_at: new Date().toISOString(),
        })
        .eq("id", fileId)
        .eq("user_id", userId)
        .select("*")
        .single();
      if (saveError) throw saveError;
      onFileSaved(saved);
      toast.success("PDF analyzed", { description: "Your study notes and file labels are ready." });
    } catch (error) {
      const { data: failed } = await supabase
        .from("study_files")
        .update({ analysis_status: "failed", updated_at: new Date().toISOString() })
        .eq("id", fileId)
        .eq("user_id", userId)
        .select("*")
        .single();
      if (failed) onFileSaved(failed);
      throw error;
    } finally {
      setAnalysisBusy(false);
    }
  }

  async function uploadPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!uploadFile) {
      toast.error("Choose a PDF to add");
      return;
    }
    const validationError = getPdfUploadError(uploadFile);
    if (validationError) {
      toast.error(validationError === "size" ? "PDFs must be 20 MB or smaller" : "Choose a PDF file");
      return;
    }
    setUploading(true);
    let fileWasSaved = false;
    try {
      const header = new TextDecoder().decode(await uploadFile.slice(0, 1024).arrayBuffer());
      if (!header.includes("%PDF-")) throw new Error("This file does not look like a readable PDF.");

      const digest = await crypto.subtle.digest("SHA-256", await uploadFile.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const { data: duplicate, error: duplicateError } = await supabase
        .from("study_files")
        .select("*")
        .eq("user_id", userId)
        .eq("sha256", sha256)
        .limit(1)
        .maybeSingle();
      if (duplicateError) throw duplicateError;
      if (duplicate) {
        onActiveFileChange(duplicate.id);
        toast.info("This PDF is already in your library", { description: "Opened the existing copy instead." });
        setUploadOpen(false);
        setUploadFile(null);
        return;
      }

      const extracted = await extractPdfText(uploadFile);
      const fileId = crypto.randomUUID();
      const storagePath = `${userId}/${fileId}-${sanitizeStorageName(uploadFile.name)}`;
      const { error: storageError } = await supabase.storage.from("student-pdfs").upload(storagePath, uploadFile, {
        contentType: "application/pdf",
        cacheControl: "3600",
        upsert: false,
      });
      if (storageError) throw storageError;

      const { data: inserted, error: insertError } = await supabase
        .from("study_files")
        .insert({
          id: fileId,
          user_id: userId,
          original_name: uploadFile.name,
          display_name: uploadFile.name.replace(/\.pdf$/i, ""),
          storage_path: storagePath,
          mime_type: "application/pdf",
          size_bytes: uploadFile.size,
          sha256,
          subject_id: uploadSubject === "none" ? null : uploadSubject,
          semester: uploadSemester.trim(),
          category: "study_material",
          analysis_status: extracted.text.trim() ? "processing" : "needs_text",
        })
        .select("*")
        .single();
      if (insertError) {
        await supabase.storage.from("student-pdfs").remove([storagePath]);
        throw insertError;
      }
      fileWasSaved = true;
      onFileSaved(inserted);
      onActiveFileChange(inserted.id);
      setUploadOpen(false);
      setUploadFile(null);
      setUploadSemester("");
      if (!extracted.text.trim()) {
        toast.info("PDF saved, but it has no selectable text", { description: "Scanned pages cannot be analyzed yet." });
        return;
      }
      await runAnalysis(inserted.id, uploadFile.name, extracted.text);
    } catch (error) {
      toast.error(fileWasSaved ? "Your PDF was saved, but analysis did not finish" : "PDF could not be added", {
        description: fileWasSaved ? "Open the file and choose Analyze again." : error instanceof Error ? error.message : "Please check the file and try again.",
      });
    } finally {
      setUploading(false);
    }
  }

  async function analyzeCurrentFile() {
    if (!activeFile) return;
    if (!documentText.trim()) {
      toast.error("This PDF has no selectable text to analyze");
      return;
    }
    try {
      await runAnalysis(activeFile.id, activeFile.original_name, documentText);
    } catch {
      toast.error("Analysis did not finish", { description: "Your PDF is safe. Choose Analyze again to retry." });
    }
  }

  async function sendQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = questionDraft.trim();
    if (!prompt || !documentText.trim() || asking) return;
    const thread = [...chatTurns, { role: "user" as const, content: prompt }].slice(-8);
    setAsking(true);
    try {
      const answer = await answerQuestion({
        data: { documentText: documentText.slice(0, MAX_STUDY_TEXT_CHARS), messages: thread },
      });
      setChatTurns([...thread, { role: "assistant" as const, content: answer }].slice(-8));
      setQuestionDraft("");
    } catch {
      toast.error("Nexora couldn't answer just now", { description: "Your question is still here; try again in a moment." });
    } finally {
      setAsking(false);
    }
  }

  async function downloadFile(file: StudyFile) {
    const { data, error } = await supabase.storage.from("student-pdfs").download(file.storage_path);
    if (error || !data) {
      toast.error("PDF could not be downloaded");
      return;
    }
    const url = URL.createObjectURL(data);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.display_name.toLowerCase().endsWith(".pdf") ? file.display_name : `${file.display_name}.pdf`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openEditor(file: StudyFile) {
    setEditingFile(file);
    setEditDisplayName(file.display_name);
    setEditCategory(file.category);
    setEditSubject(file.subject_id ?? "none");
    setEditSemester(file.semester);
    setEditTags(file.tags.join(", "));
  }

  async function saveMetadata(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingFile || !editDisplayName.trim()) return;
    setSavingMetadata(true);
    const tags = [...new Set(editTags.split(",").map((tag) => tag.trim()).filter(Boolean).map((tag) => tag.slice(0, 40)))].slice(0, 12);
    const { data, error } = await supabase
      .from("study_files")
      .update({
        display_name: editDisplayName.trim().slice(0, 150),
        category: editCategory,
        subject_id: editSubject === "none" ? null : editSubject,
        semester: editSemester.trim().slice(0, 60),
        tags,
        updated_at: new Date().toISOString(),
      })
      .eq("id", editingFile.id)
      .eq("user_id", userId)
      .select("*")
      .single();
    setSavingMetadata(false);
    if (error) {
      toast.error("File details could not be saved");
      return;
    }
    onFileSaved(data);
    setEditingFile(null);
    toast.success("File details updated");
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const file = deleteTarget;
    const { error: storageError } = await supabase.storage.from("student-pdfs").remove([file.storage_path]);
    if (storageError) {
      toast.error("The PDF could not be removed from private storage");
      return;
    }
    const { error: rowError } = await supabase.from("study_files").delete().eq("id", file.id).eq("user_id", userId);
    if (rowError) {
      toast.error("The file record could not be removed", { description: "Try again to finish removing it." });
      return;
    }
    onFileRemoved(file.id);
    setDeleteTarget(null);
    toast.success("PDF removed from your library");
  }

  const uploadDialog = <Dialog open={uploadOpen} onOpenChange={(open) => { setUploadOpen(open); if (!open) setUploadFile(null); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]">
      <DialogHeader><DialogTitle>Add a study PDF</DialogTitle><DialogDescription>Keep the original private, then generate study notes and file labels.</DialogDescription></DialogHeader>
      <form className="space-y-5" onSubmit={(event) => void uploadPdf(event)}>
        <div className="space-y-2"><Label htmlFor="study-pdf">PDF file</Label><Input ref={fileInputRef} id="study-pdf" type="file" accept="application/pdf,.pdf" onChange={(event) => {
          const nextFile = event.currentTarget.files?.[0] ?? null;
          if (!nextFile) return;
          const error = getPdfUploadError(nextFile);
          if (error) {
            toast.error(error === "size" ? "PDFs must be 20 MB or smaller" : "Choose a PDF file");
            event.currentTarget.value = "";
            return;
          }
          setUploadFile(nextFile);
        }} />
          {uploadFile && <p className="text-xs text-muted-foreground">{uploadFile.name} · {fileSizeLabel(uploadFile.size)}</p>}
          <p className="text-xs text-muted-foreground">PDF only · up to {fileSizeLabel(MAX_PDF_SIZE_BYTES)}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="upload-subject">Subject</Label><Select value={uploadSubject} onValueChange={setUploadSubject}><SelectTrigger id="upload-subject"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No subject</SelectItem>{subjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="upload-semester">Semester</Label><Input id="upload-semester" maxLength={60} placeholder="e.g. Fall 2026" value={uploadSemester} onChange={(event) => setUploadSemester(event.target.value)} /></div>
        </div>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button><Button type="submit" disabled={uploading || analysisBusy || !uploadFile} className="gap-2">{uploading || analysisBusy ? <LoaderCircle className="size-4 animate-spin" /> : <Upload className="size-4" />}{uploading ? "Saving PDF…" : analysisBusy ? "Analyzing…" : "Add and analyze"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;

  const editDialog = <Dialog open={Boolean(editingFile)} onOpenChange={(open) => { if (!open) setEditingFile(null); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]">
      <DialogHeader><DialogTitle>Organize PDF</DialogTitle><DialogDescription>Change the name, folder label, subject, semester, or search tags.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(event) => void saveMetadata(event)}>
        <div className="space-y-2"><Label htmlFor="edit-file-name">File name</Label><Input id="edit-file-name" maxLength={150} value={editDisplayName} onChange={(event) => setEditDisplayName(event.target.value)} required /></div>
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="edit-file-category">Folder</Label><Select value={editCategory} onValueChange={setEditCategory}><SelectTrigger id="edit-file-category"><SelectValue /></SelectTrigger><SelectContent>{categoryOptions.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label htmlFor="edit-file-subject">Subject</Label><Select value={editSubject} onValueChange={setEditSubject}><SelectTrigger id="edit-file-subject"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No subject</SelectItem>{subjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.name}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <div className="space-y-2"><Label htmlFor="edit-file-semester">Semester</Label><Input id="edit-file-semester" maxLength={60} placeholder="e.g. Fall 2026" value={editSemester} onChange={(event) => setEditSemester(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="edit-file-tags">Search tags</Label><Input id="edit-file-tags" maxLength={500} placeholder="comma, separated, tags" value={editTags} onChange={(event) => setEditTags(event.target.value)} /></div>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setEditingFile(null)}>Cancel</Button><Button type="submit" disabled={savingMetadata}>{savingMetadata ? <LoaderCircle className="size-4 animate-spin" /> : "Save details"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;

  const deleteDialog = <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
    <DialogContent className="sm:max-w-[420px]"><DialogHeader><DialogTitle>Remove this PDF?</DialogTitle><DialogDescription>The private PDF and its saved notes will be deleted from your library.</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="outline" onClick={() => setDeleteTarget(null)}>Keep PDF</Button><Button variant="destructive" onClick={() => void confirmDelete()}>Remove PDF</Button></DialogFooter>
    </DialogContent>
  </Dialog>;

  if (view === "organizer") {
    return <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div><p className="mb-1 flex items-center gap-2 text-xs font-medium text-primary"><FolderOpen className="size-3.5" />NEXORA STUDY TOOLS</p><h2 className="text-xl font-semibold sm:text-2xl">File Organizer</h2><p className="mt-1 text-sm text-muted-foreground">Your private PDFs, organized by class, semester, and purpose.</p></div>
        <Button className="gap-2" onClick={() => setUploadOpen(true)}><Plus className="size-4" />Add PDF</Button>
      </div>
      <div className="mb-5 flex flex-wrap gap-2"><div className="relative min-w-[190px] flex-1 sm:max-w-sm"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search files" placeholder="Search names, tags, or classes" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" /></div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}><SelectTrigger aria-label="Filter by folder" className="w-[160px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All folders</SelectItem>{categoryOptions.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
        <Select value={subjectFilter} onValueChange={setSubjectFilter}><SelectTrigger aria-label="Filter by subject" className="w-[160px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All subjects</SelectItem>{subjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.name}</SelectItem>)}</SelectContent></Select>
      </div>
      <div className="mb-3 flex items-center justify-between border-b border-border pb-3 text-xs text-muted-foreground"><span>{visibleFiles.length} PDF{visibleFiles.length === 1 ? "" : "s"}</span><span>Private to your account</span></div>
      {visibleFiles.length ? <div className="divide-y divide-border border-b border-border">{visibleFiles.map((file) => <article key={file.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
        <div className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileText className="size-5" /></div>
        <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="max-w-full truncate text-sm font-semibold">{file.display_name}</h3><span className={`rounded-sm px-2 py-1 text-[10px] font-medium ${fileStatusClass(file.analysis_status)}`}>{fileStatusLabel(file.analysis_status)}</span></div>
          <p className="mt-1 text-xs text-muted-foreground">{categoryName(file.category)}{file.semester ? ` · ${file.semester}` : ""}{file.size_bytes ? ` · ${fileSizeLabel(file.size_bytes)}` : ""}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span>{subjects.find((subject) => subject.id === file.subject_id)?.name ?? "No subject"}</span>{file.tags.slice(0, 5).map((tag) => <span key={tag} className="text-primary">#{tag}</span>)}{file.detected_due_date && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3" />Due {dateLabel(file.detected_due_date)}</span>}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto"><Button variant="ghost" size="icon" aria-label={`Open ${file.display_name} in reader`} title="Open in AI reader" onClick={() => onOpenReader(file.id)}><BookOpenCheck /></Button><Button variant="ghost" size="icon" aria-label={`Download ${file.display_name}`} title="Download PDF" onClick={() => void downloadFile(file)}><Download /></Button><Button variant="ghost" size="icon" aria-label={`Organize ${file.display_name}`} title="Edit details" onClick={() => openEditor(file)}><Pencil /></Button><Button variant="ghost" size="icon" aria-label={`Remove ${file.display_name}`} title="Remove PDF" className="text-muted-foreground hover:text-destructive" onClick={() => setDeleteTarget(file)}><Trash2 /></Button></div>
      </article>)}</div> : <div className="border-y border-dashed border-border py-16 text-center"><FolderOpen className="mx-auto size-7 text-muted-foreground" /><h3 className="mt-3 font-medium">{files.length ? "No PDFs match these filters" : "Your study library is ready"}</h3><p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{files.length ? "Try a different search or folder." : "Add a course PDF to create searchable notes, tags, and revision questions."}</p>{!files.length && <Button className="mt-4 gap-2" onClick={() => setUploadOpen(true)}><FileUp className="size-4" />Add your first PDF</Button>}</div>}
      {uploadDialog}{editDialog}{deleteDialog}
    </div>;
  }

  return <div>
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><p className="mb-1 flex items-center gap-2 text-xs font-medium text-primary"><BrainCircuit className="size-3.5" />NEXORA STUDY TOOLS</p><h2 className="text-xl font-semibold sm:text-2xl">AI PDF Reader</h2><p className="mt-1 text-sm text-muted-foreground">Read a private course PDF, turn it into study notes, and ask questions.</p></div>
      <Button className="gap-2" onClick={() => setUploadOpen(true)}><Plus className="size-4" />Add PDF</Button>
    </div>
    {!files.length ? <div className="border-y border-dashed border-border py-16 text-center"><BookOpenCheck className="mx-auto size-7 text-muted-foreground" /><h3 className="mt-3 font-medium">Bring a PDF into your study space</h3><p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Your file stays private while Nexora creates summaries, key points, questions, and a revision quiz.</p><Button className="mt-4 gap-2" onClick={() => setUploadOpen(true)}><FileUp className="size-4" />Choose a PDF</Button></div> : <>
      <div className="mb-5 flex flex-wrap items-center gap-2"><Select value={activeFile?.id ?? "none"} onValueChange={(id) => onActiveFileChange(id)}><SelectTrigger aria-label="Choose study PDF" className="min-w-[220px] flex-1 sm:max-w-sm"><SelectValue placeholder="Choose a PDF" /></SelectTrigger><SelectContent>{files.map((file) => <SelectItem key={file.id} value={file.id}>{file.display_name}</SelectItem>)}</SelectContent></Select>
        {activeFile && <><Button variant="outline" className="gap-2" onClick={() => void downloadFile(activeFile)}><Download className="size-4" /><span className="hidden sm:inline">Download</span></Button>{activeFile.analysis_status !== "ready" && <Button variant="outline" disabled={analysisBusy || readerLoading || !documentText.trim()} className="gap-2" onClick={() => void analyzeCurrentFile()}>{analysisBusy ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}{activeFile.analysis_status === "failed" ? "Analyze again" : "Analyze PDF"}</Button>}</>}
      </div>
      {activeFile && <div className="grid gap-8 xl:grid-cols-[minmax(0,1.05fr)_minmax(350px,0.95fr)]">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{activeFile.display_name}</p><p className="mt-1 text-xs text-muted-foreground">{activeFile.original_name} · {fileSizeLabel(activeFile.size_bytes)}</p></div><span className={`shrink-0 rounded-sm px-2 py-1 text-[10px] font-medium ${fileStatusClass(activeFile.analysis_status)}`}>{fileStatusLabel(activeFile.analysis_status)}</span></div>
          <div className="min-h-[420px] overflow-hidden border border-border bg-muted/40 sm:min-h-[640px]">{previewUrl ? <iframe title={`PDF preview: ${activeFile.display_name}`} src={previewUrl} className="h-[420px] w-full bg-background sm:h-[640px]" /> : <div className="grid min-h-[420px] place-items-center text-center sm:min-h-[640px]">{readerLoading ? <div><LoaderCircle className="mx-auto size-6 animate-spin text-primary" /><p className="mt-3 text-sm text-muted-foreground">Opening your private PDF…</p></div> : <p className="max-w-xs px-4 text-sm text-muted-foreground">{readerError || "PDF preview is unavailable."}</p>}</div>}</div>
          {readerLoading && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" />Extracting selectable text for study tools</p>}
          {readerError && !readerLoading && <p className="mt-3 flex items-start gap-2 text-xs text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" />{readerError}</p>}
        </section>
        <section className="min-w-0 space-y-8">
          {activeFile.analysis_status === "ready" ? <>
            <section className="border-t border-border pt-5"><p className="text-xs font-medium text-primary">SUMMARY</p><p className="mt-3 text-sm leading-6">{activeFile.summary}</p></section>
            <section className="border-t border-border pt-5"><div className="mb-3 flex items-center gap-2"><Sparkles className="size-4 text-primary" /><h3 className="text-sm font-semibold">Key points</h3></div>{keyPoints.length ? <ul className="space-y-3">{keyPoints.map((point, index) => <li key={`${index}-${point}`} className="flex gap-3 text-sm leading-6"><span className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-secondary text-[10px] font-semibold text-secondary-foreground">{index + 1}</span><span>{point}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">No key points were saved for this PDF.</p>}</section>
            {activeFile.suggested_task_title && activeFile.task_id === null && <section className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4"><div><p className="flex items-center gap-2 text-xs font-medium text-primary"><AlarmClock className="size-4" />TASK SUGGESTION</p><p className="mt-1 text-sm font-semibold">{activeFile.suggested_task_title}</p><p className="mt-1 text-xs text-muted-foreground">{activeFile.detected_due_date ? `Detected due ${dateLabel(activeFile.detected_due_date)}` : "Review before adding it to your planner"}</p></div><Button variant="outline" className="gap-2" onClick={() => onReviewSuggestedTask(activeFile)}>Review task <ArrowRight className="size-4" /></Button></section>}
            <section className="border-t border-border pt-5"><div className="mb-3 flex items-center gap-2"><MessageCircle className="size-4 text-primary" /><h3 className="text-sm font-semibold">Ask this PDF</h3></div><div className="mb-4 max-h-72 space-y-3 overflow-y-auto pr-1" aria-live="polite">{chatTurns.length ? chatTurns.map((turn, index) => <div key={`${index}-${turn.role}`} className={`max-w-[95%] whitespace-pre-wrap rounded-md px-3 py-2.5 text-sm leading-6 ${turn.role === "assistant" ? "bg-secondary text-secondary-foreground" : "ml-auto bg-primary/10 text-foreground"}`}><p className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">{turn.role === "assistant" ? "Nexora" : "You"}</p>{turn.content}</div>) : <p className="text-xs text-muted-foreground">Ask for an explanation, a definition, or a detail from this document.</p>}</div>
              <form className="space-y-2" onSubmit={(event) => void sendQuestion(event)}><Textarea aria-label="Ask a question about this PDF" maxLength={600} rows={2} placeholder="What should I remember from this chapter?" value={questionDraft} onChange={(event) => setQuestionDraft(event.target.value)} disabled={readerLoading || !documentText.trim() || asking} /><div className="flex items-center justify-between gap-3"><span className="text-[11px] text-muted-foreground">Answers use this PDF only.</span><Button type="submit" size="sm" disabled={readerLoading || !documentText.trim() || asking || !questionDraft.trim()} className="gap-2">{asking ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}{asking ? "Thinking…" : "Ask"}</Button></div></form>
            </section>
            <section className="border-t border-border pt-5"><div className="mb-3 flex items-center gap-2"><CircleAlert className="size-4 text-primary" /><h3 className="text-sm font-semibold">Key questions & answers</h3></div>{questions.length ? <div className="divide-y divide-border">{questions.map((item, index) => <details key={`${index}-${item.question}`} className="group py-3"><summary className="cursor-pointer list-none text-sm font-medium marker:hidden">{item.question}<span className="float-right text-muted-foreground group-open:rotate-180">⌄</span></summary><p className="mt-2 text-sm leading-6 text-muted-foreground">{item.answer}</p></details>)}</div> : <p className="text-sm text-muted-foreground">Questions will appear after the PDF is analyzed.</p>}</section>
            <section className="border-t border-border pt-5"><div className="mb-3 flex items-center gap-2"><BookOpenCheck className="size-4 text-primary" /><h3 className="text-sm font-semibold">Revision quiz</h3></div>{quiz.length ? <div className="space-y-5">{quiz.map((item, index) => {
              const answerKey = `${activeFile.id}-${index}`;
              const selected = quizAnswers[answerKey];
              const isCorrect = selected === String(item.answerIndex);
              return <div key={`${index}-${item.question}`} className="border-b border-border pb-4 last:border-0"><p className="text-sm font-medium">{index + 1}. {item.question}</p><Select value={selected ?? "unset"} onValueChange={(value) => { setQuizAnswers((current) => ({ ...current, [answerKey]: value })); setQuizChecked(false); }}><SelectTrigger aria-label={`Answer question ${index + 1}`} className="mt-3 w-full"><SelectValue placeholder="Choose an answer" /></SelectTrigger><SelectContent><SelectItem value="unset">Choose an answer</SelectItem>{item.options.map((option, optionIndex) => <SelectItem key={optionIndex} value={String(optionIndex)}>{option}</SelectItem>)}</SelectContent></Select>{quizChecked && <p className={`mt-2 text-xs ${isCorrect ? "text-mint" : "text-destructive"}`}>{isCorrect ? "Correct" : `Answer: ${item.options[item.answerIndex]}`} · {item.explanation}</p>}</div>;
            })}<div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={quiz.length !== Object.keys(quizAnswers).filter((key) => key.startsWith(`${activeFile.id}-`)).length} onClick={() => setQuizChecked(true)} className="gap-2"><Check className="size-4" />Check answers</Button>{quizChecked && <span className="text-sm font-medium">{quiz.reduce((score, item, index) => score + (quizAnswers[`${activeFile.id}-${index}`] === String(item.answerIndex) ? 1 : 0), 0)} / {quiz.length} correct</span>}</div></div> : <p className="text-sm text-muted-foreground">A multiple-choice revision quiz will appear after analysis.</p>}</section>
          </> : <div className="border-y border-dashed border-border py-9"><div className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary"><Sparkles className="size-5" /></div><h3 className="mt-4 text-base font-semibold">Your study notes will appear here</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">Nexora can create a summary, important points, practice questions, a quiz, and searchable file labels from selectable PDF text.</p><div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="size-3.5 text-mint" />Private PDF</span><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="size-3.5 text-mint" />Real AI analysis</span><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="size-3.5 text-mint" />Task suggestions</span></div>{activeFile.analysis_status === "processing" && <p className="mt-5 flex items-center gap-2 text-sm text-sky"><LoaderCircle className="size-4 animate-spin" />Analysis is in progress</p>}</div>}
          {documentText.length > MAX_STUDY_TEXT_CHARS && <p className="border-t border-border pt-3 text-xs text-muted-foreground">For very long PDFs, AI tools use the first {MAX_STUDY_TEXT_CHARS.toLocaleString()} characters.</p>}
        </section>
      </div>}
    </>}
    {uploadDialog}{editDialog}{deleteDialog}
  </div>;
}

type DeadlineWatchProps = {
  tasks: StudyTask[];
  subjects: Subject[];
  onAddTask: () => void;
  onEditTask: (task: StudyTask) => void;
  onOpenTasks: () => void;
};

function workloadClass(level: "clear" | "green" | "yellow" | "red"): string {
  if (level === "green") return "bg-mint/15 text-mint";
  if (level === "yellow") return "bg-gold/20 text-gold";
  if (level === "red") return "bg-destructive/10 text-destructive";
  return "bg-muted text-muted-foreground";
}

function workloadName(level: "clear" | "green" | "yellow" | "red"): string {
  if (level === "green") return "Light";
  if (level === "yellow") return "Busy";
  if (level === "red") return "Heavy";
  return "Open";
}

export function DeadlineWatch({ tasks, subjects, onAddTask, onEditTask, onOpenTasks }: DeadlineWatchProps) {
  const today = todayKey();
  const urgent = getUrgentTasks(tasks, today);
  const conflicts = findDeadlineConflicts(tasks);
  const workload = getUpcomingWorkload(tasks, today, 14);
  const recommended = sortRecommendedTasks(tasks.filter((task) => task.status !== "completed")).slice(0, 3);
  const overdueCount = urgent.filter((task) => task.due_date && task.due_date < today).length;
  const todayCount = urgent.filter((task) => task.due_date === today).length;

  return <div>
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="mb-1 flex items-center gap-2 text-xs font-medium text-primary"><AlarmClock className="size-3.5" />NEXORA STUDY TOOLS</p><h2 className="text-xl font-semibold sm:text-2xl">Deadline Watch</h2><p className="mt-1 text-sm text-muted-foreground">Conflicts, urgent work, and a clear next step for the next two weeks.</p></div><div className="flex gap-2"><Button variant="outline" onClick={onOpenTasks}>All tasks</Button><Button onClick={onAddTask} className="gap-2"><Plus className="size-4" />New task</Button></div></div>
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-border py-5 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Urgent items</p><p className="mt-1 text-2xl font-semibold">{urgent.length}</p></div><div><p className="text-xs text-muted-foreground">Past due</p><p className="mt-1 text-2xl font-semibold text-destructive">{overdueCount}</p></div><div><p className="text-xs text-muted-foreground">Due today</p><p className="mt-1 text-2xl font-semibold">{todayCount}</p></div><div><p className="text-xs text-muted-foreground">Same-day conflicts</p><p className="mt-1 text-2xl font-semibold">{conflicts.length}</p></div></div>

    {urgent.length > 0 && <section className="mt-7 border-l-2 border-destructive bg-destructive/5 px-4 py-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="flex items-center gap-2 text-sm font-semibold"><CircleAlert className="size-4 text-destructive" />Deadline reminder</p><p className="mt-1 text-sm text-muted-foreground">{overdueCount ? `${overdueCount} overdue` : "Nothing overdue"}{overdueCount && todayCount ? " · " : ""}{todayCount ? `${todayCount} due today` : ""}</p></div><Button variant="ghost" size="sm" onClick={onOpenTasks}>Review tasks <ArrowRight className="size-4" /></Button></div></section>}

    <div className="mt-9 grid gap-9 xl:grid-cols-[minmax(0,1.1fr)_minmax(300px,0.9fr)]">
      <section><div className="mb-4"><p className="text-xs font-medium text-primary">14-DAY OUTLOOK</p><h3 className="mt-1 text-lg font-semibold">Workload by date</h3><p className="mt-1 text-sm text-muted-foreground">Green is one task, yellow is two, red is three or more.</p></div>
        <div className="divide-y divide-border border-y border-border">{workload.map((day) => <div key={day.date} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{dateLabel(day.date)}{day.date === today ? <span className="ml-2 text-xs text-primary">Today</span> : null}</p><p className="mt-1 truncate text-xs text-muted-foreground">{day.tasks.length ? day.tasks.map((task) => task.title).join(" · ") : "No deadlines"}</p></div><span className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold ${workloadClass(day.level)}`}>{day.tasks.length}</span><span className="w-12 shrink-0 text-right text-[10px] font-semibold uppercase text-muted-foreground">{workloadName(day.level)}</span></div>)}</div>
      </section>
      <div className="space-y-9">
        <section><div className="mb-4"><p className="text-xs font-medium text-primary">FIRST THINGS FIRST</p><h3 className="mt-1 text-lg font-semibold">Suggested focus blocks</h3><p className="mt-1 text-sm text-muted-foreground">A practical order based on due date and priority.</p></div>
          {recommended.length ? <div className="divide-y divide-border border-y border-border">{recommended.map((task, index) => <div key={task.id} className="flex items-center gap-3 py-3"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">{index + 1}</span><button className="min-w-0 flex-1 text-left" onClick={() => onEditTask(task)}><span className="block truncate text-sm font-medium">{task.title}</span><span className="mt-1 block text-xs text-muted-foreground">{task.due_date ? `Due ${dateLabel(task.due_date)}` : "No due date"} · 25-minute focus block</span></button><span className={`text-[10px] font-semibold uppercase ${task.priority === "high" ? "text-primary" : task.priority === "medium" ? "text-gold" : "text-muted-foreground"}`}>{task.priority}</span></div>)}</div> : <p className="border-y border-dashed border-border py-6 text-sm text-muted-foreground">Your task list is clear. Add an item whenever something comes up.</p>}
        </section>
        <section><div className="mb-4"><p className="text-xs font-medium text-primary">OVERLAPPING DUE DATES</p><h3 className="mt-1 text-lg font-semibold">Same-day conflicts</h3></div>
          {conflicts.length ? <div className="divide-y divide-border border-y border-border">{conflicts.map((conflict) => <div key={conflict.date} className="py-4"><p className="mb-2 flex items-center gap-2 text-sm font-semibold"><CalendarDays className="size-4 text-destructive" />{dateLabel(conflict.date)} · {conflict.tasks.length} tasks</p><div className="space-y-1">{conflict.tasks.map((task) => <button key={task.id} onClick={() => onEditTask(task)} className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm"><span className="truncate">{task.title}</span><span className="shrink-0 text-xs text-muted-foreground">{subjects.find((subject) => subject.id === task.subject_id)?.name ?? "No subject"}</span></button>)}</div></div>)}</div> : <p className="border-y border-dashed border-border py-6 text-sm text-muted-foreground">No unfinished tasks share a due date.</p>}
        </section>
        <section className="border-t border-border pt-5"><p className="flex items-center gap-2 text-xs font-medium text-primary"><CheckCircle2 className="size-4" />IN-APP REMINDERS</p><p className="mt-2 text-sm leading-6 text-muted-foreground">Overdue and today’s items appear here and on your study overview. Keep your due dates current to keep the reminders useful.</p></section>
      </div>
    </div>
  </div>;
}