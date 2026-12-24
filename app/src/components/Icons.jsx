import {
  ArrowLeft, BarChart3, Book, Bookmark, BookOpen, Check, ChevronDown, ChevronRight, ChevronUp,
  Clock, Download, Eye, EyeOff, Flame, Gift, HardDrive, Headphones, Heart, Home, Info, Lock, LogOut, Menu,
  MessageSquare, Mic, Monitor, Moon, MoreHorizontal, Phone, Play, Plus, Repeat, Search, Send,
  Settings, SkipBack, SkipForward, SlidersHorizontal, Smartphone, Sparkles, SquarePen, Star,
  Sun, Trash, Trash2, User, Volume2, X,
} from 'lucide-react'

const ICON_MAP = {
  home: Home, heart: Heart, book: Book, bookOpen: BookOpen, settings: Settings, search: Search,
  play: Play, user: User, clock: Clock, bookmark: Bookmark, check: Check, moreHorizontal: MoreHorizontal,
  eye: Eye, eyeOff: EyeOff, skipBack: SkipBack, skipForward: SkipForward, repeat: Repeat,
  volume: Volume2, volume2: Volume2, slidersHorizontal: SlidersHorizontal, messageSquare: MessageSquare,
  plus: Plus, trash2: Trash2, trash: Trash, arrowLeft: ArrowLeft, chevronRight: ChevronRight,
  chevronUp: ChevronUp, chevronDown: ChevronDown, monitor: Monitor, sun: Sun, moon: Moon,
  barChart: BarChart3, send: Send, gift: Gift, logOut: LogOut, info: Info, smartPhone: Smartphone,
  menu: Menu, x: X, sparkles: Sparkles, headphones: Headphones, flame: Flame, phone: Phone,
  lock: Lock, star: Star, squarePen: SquarePen, mic: Mic, download: Download, hardDrive: HardDrive,
}

export function Icon({ name, size = 20, strokeWidth = 1.9, className = '', fill = 'none' }) {
  const C = ICON_MAP[name]
  if (!C) return null
  return <C size={size} strokeWidth={strokeWidth} fill={name === 'play' && fill === 'none' ? 'currentColor' : fill} className={('icon ' + className).trim()} aria-hidden="true" />
}
