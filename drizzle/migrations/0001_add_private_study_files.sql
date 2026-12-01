CREATE TABLE public.study_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  original_name text NOT NULL,
  display_name text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (mime_type = 'application/pdf'),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 20971520),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  category text NOT NULL DEFAULT 'study_material' CHECK (category IN ('assignment', 'project', 'notes', 'certificate', 'study_material')),
  semester text NOT NULL DEFAULT '',
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  summary text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  key_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  key_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  quiz jsonb NOT NULL DEFAULT '[]'::jsonb,
  suggested_task_title text,
  detected_due_date date,
  analysis_status text NOT NULL DEFAULT 'pending' CHECK (analysis_status IN ('pending', 'ready', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, sha256)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_files TO authenticated;
GRANT ALL ON public.study_files TO service_role;
ALTER TABLE public.study_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Students manage their own study files"
  ON public.study_files
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND storage_path LIKE user_id::text || '/%'
    AND (subject_id IS NULL OR EXISTS (
      SELECT 1 FROM public.subjects s WHERE s.id = study_files.subject_id AND s.user_id = auth.uid()
    ))
    AND (task_id IS NULL OR EXISTS (
      SELECT 1 FROM public.tasks t WHERE t.id = study_files.task_id AND t.user_id = auth.uid()
    ))
  );
CREATE INDEX study_files_user_created_idx ON public.study_files (user_id, created_at DESC);
CREATE INDEX study_files_user_category_idx ON public.study_files (user_id, category);
CREATE POLICY "Students read their own stored PDFs"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'student-pdfs' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Students upload PDFs to their own folder"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'student-pdfs' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Students update PDFs in their own folder"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'student-pdfs' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'student-pdfs' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Students delete PDFs in their own folder"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'student-pdfs' AND (storage.foldername(name))[1] = auth.uid()::text);
COMMENT ON TABLE public.study_files IS 'Private uploaded student PDFs and their study metadata.';