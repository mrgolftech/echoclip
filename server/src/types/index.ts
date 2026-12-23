import type { Request } from 'express';

export interface User {
  id: number; phone: string; password: string; name?: string; nickname?: string;
  email?: string; avatar?: string; role?: string; is_active?: number; token_version?: number; created_at: string;
}

export interface Video {
  id: number; episode: number; source_episode?: number; original_id?: string; title: string; author?: string;
  duration?: string; category?: string; level?: string; accent?: string; gender?: string;
  cover_url?: string; video_url?: string; audio_url?: string; youtube_url?: string;
  has_deep_reading: number; transcript: string; vocab: string; created_at: string;
}

export interface TranscriptItem {
  id: string; text: string; cn: string; start: number; end: number;
  words: { word: string; start: number; end: number }[];
  analysis?: { context: string; takeaway: string; phonetics: string; expressions: { phrase: string; example_cn: string; example_en: string; explanation: string }[] };
  pause_at?: number; pause_src?: string; resume_at?: number | null;
}

export interface VocabItem {
  id: string; type: string; word: string; ipa_uk?: string; ipa_us?: string;
  meaning: string; examples?: { cn: string; en: string }[]; collocations?: string[];
}

export interface VideoResponse {
  id: string; episode: number; title: string; author?: string; duration?: string;
  category?: string; level?: string; accent?: string; gender?: string;
  cover?: string; video_url?: string; audio_url?: string; youtube_url?: string;
  podcast_url?: string; has_deep_reading?: boolean;
  transcript?: TranscriptItem[]; vocab?: VocabItem[];
  prevVideo?: { id: string; episode: number; title: string };
  nextVideo?: { id: string; episode: number; title: string };
}

export interface AuthRequest extends Request {
  user?: { id: number; phone: string; role?: string; deviceId?: string; tokenVersion?: number };
  deviceId?: string;
}
