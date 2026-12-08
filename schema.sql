-- GlobalSound database schema (PostgreSQL / Supabase-compatible)
CREATE TABLE public.tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL,          -- Natural Earth / ISO 3166 numeric id of the country
  country_name text NOT NULL,
  subdivision_code text,               -- Natural Earth admin-1 adm1_code
  subdivision_name text,
  title text NOT NULL,
  artist text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1000 AND 2100),
  genres text[] NOT NULL DEFAULT '{}',
  language text,
  source_url text NOT NULL,            -- link pasted by the contributor
  platform text NOT NULL DEFAULT 'youtube', -- audio (uploaded file) | youtube | youtube_music | spotify | soundcloud | deezer | bandcamp | apple_music | other
  embed_id text,                       -- video id / track id used by the player
  musicbrainz_url text,
  musicbrainz_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, -- raw oEmbed + MusicBrainz metadata
  added_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tracks_title_len CHECK (char_length(title) <= 300),
  CONSTRAINT tracks_artist_len CHECK (char_length(artist) <= 300),
  CONSTRAINT tracks_url_len CHECK (char_length(source_url) <= 1000)
);
GRANT SELECT, INSERT ON public.tracks TO anon, authenticated;
GRANT ALL ON public.tracks TO service_role;
ALTER TABLE public.tracks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read tracks" ON public.tracks FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Anyone can add tracks" ON public.tracks FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE INDEX tracks_country_idx ON public.tracks (country_code, year);

-- ---------- Audio files (independent storage) ----------
-- Public bucket "audio": anyone can listen; anyone can add a file (25 MB max, audio only); nobody can overwrite or delete publicly.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('audio', 'audio', true, 26214400,
        ARRAY['audio/mpeg','audio/mp4','audio/x-m4a','audio/ogg','audio/flac','audio/wav'])
ON CONFLICT (id) DO NOTHING;
CREATE POLICY "Anyone can listen to audio" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'audio');
CREATE POLICY "Anyone can add audio" ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'audio');
