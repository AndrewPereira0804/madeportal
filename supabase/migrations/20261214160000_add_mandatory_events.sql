-- Required attendance is metadata on the existing event. Existing event
-- ownership, role and audience policies continue to govern access and writes.
ALTER TABLE public.events ADD COLUMN is_mandatory boolean NOT NULL DEFAULT false;

GRANT INSERT (is_mandatory), UPDATE (is_mandatory) ON public.events TO authenticated;

COMMENT ON COLUMN public.events.is_mandatory IS
  'Whether attendance is mandatory. Existing event audiences and management permissions still apply.';
