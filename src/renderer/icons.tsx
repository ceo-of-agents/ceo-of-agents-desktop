// The one stroke icon set (Lucide, ISC licence; see THIRD_PARTY_NOTICES.md): 16 px, 1.75 stroke, currentColor.
import type { ComponentType } from 'react';
import {
  AlertCircle as LAlertCircle,
  ArrowDown as LArrowDown,
  ArrowLeft as LArrowLeft,
  ArrowRightLeft as LArrowRightLeft,
  ArrowUp as LArrowUp,
  Check as LCheck,
  ChevronLeft as LChevronLeft,
  ChevronsLeft as LChevronsLeft,
  ChevronsRight as LChevronsRight,
  ChevronRight as LChevronRight,
  CircleDot as LCircleDot,
  ExternalLink as LExternalLink,
  File as LFile,
  FileText as LFileText,
  Film as LFilm,
  Music as LMusic,
  Paperclip as LPaperclip,
  GitPullRequest as LGitPullRequest,
  Maximize2 as LMaximize2,
  Copy as LCopy,
  Ellipsis as LEllipsis,
  FolderOpen as LFolderOpen,
  Link as LLink,
  LayoutList as LLayoutList,
  FolderPlus as LFolderPlus,
  Info as LInfo,
  Network as LNetwork,
  MessageSquare as LMessageSquare,
  PanelRight as LPanelRight,
  Plus as LPlus,
  RefreshCw as LRefreshCw,
  Settings as LSettings,
  LibraryBig as LLibraryBig,
  ShieldCheck as LShieldCheck,
  ShieldAlert as LShieldAlert,
  ShieldX as LShieldX,
  BadgeCheck as LBadgeCheck,
  Hourglass as LHourglass,
  GitFork as LGitFork,
  TriangleAlert as LTriangleAlert,
  FileWarning as LFileWarning,
  CircleAlert as LCircleAlert,
  Wrench as LWrench,
  User as LUser,
  Undo2 as LUndo2,
  Search as LSearch,
  ChevronDown as LChevronDown,
  FileCode as LFileCode,
  Folder as LFolder,
  X as LX,
  type LucideProps,
} from 'lucide-react';

export type IconProps = LucideProps;

function withDefaults(Icon: ComponentType<LucideProps>): ComponentType<LucideProps> {
  const Wrapped = (props: LucideProps) => <Icon size={16} strokeWidth={1.75} aria-hidden="true" {...props} />;
  Wrapped.displayName = `Icon(${Icon.displayName ?? 'icon'})`;
  return Wrapped;
}

export const ArrowUp = withDefaults(LArrowUp);
export const ArrowDown = withDefaults(LArrowDown);
export const ArrowLeft = withDefaults(LArrowLeft);
export const PanelRight = withDefaults(LPanelRight);
export const Settings = withDefaults(LSettings);
export const Plus = withDefaults(LPlus);
export const ChevronRight = withDefaults(LChevronRight);
export const ChevronLeft = withDefaults(LChevronLeft);
export const ChevronsLeft = withDefaults(LChevronsLeft);
export const ChevronsRight = withDefaults(LChevronsRight);
export const CircleDot = withDefaults(LCircleDot);
export const ExternalLink = withDefaults(LExternalLink);
export const GitPullRequest = withDefaults(LGitPullRequest);
export const Maximize2 = withDefaults(LMaximize2);
export const Check = withDefaults(LCheck);
export const Copy = withDefaults(LCopy);
export const X = withDefaults(LX);
export const File = withDefaults(LFile);
export const FileText = withDefaults(LFileText);
export const Film = withDefaults(LFilm);
export const Music = withDefaults(LMusic);
export const Paperclip = withDefaults(LPaperclip);
export const AlertCircle = withDefaults(LAlertCircle);
export const RefreshCw = withDefaults(LRefreshCw);
export const ArrowRightLeft = withDefaults(LArrowRightLeft);
export const MessageSquare = withDefaults(LMessageSquare);
export const Network = withDefaults(LNetwork);
export const Ellipsis = withDefaults(LEllipsis);
export const FolderPlus = withDefaults(LFolderPlus);
export const FolderOpen = withDefaults(LFolderOpen);
export const Link = withDefaults(LLink);
export const LayoutList = withDefaults(LLayoutList);
export const Info = withDefaults(LInfo);
export const LibraryBig = withDefaults(LLibraryBig);
export const ShieldCheck = withDefaults(LShieldCheck);
export const ShieldAlert = withDefaults(LShieldAlert);
export const ShieldX = withDefaults(LShieldX);
export const BadgeCheck = withDefaults(LBadgeCheck);
export const Hourglass = withDefaults(LHourglass);
export const GitFork = withDefaults(LGitFork);
export const TriangleAlert = withDefaults(LTriangleAlert);
export const FileWarning = withDefaults(LFileWarning);
export const CircleAlert = withDefaults(LCircleAlert);
export const Wrench = withDefaults(LWrench);
export const User = withDefaults(LUser);
export const Undo2 = withDefaults(LUndo2);
export const Search = withDefaults(LSearch);
export const ChevronDown = withDefaults(LChevronDown);
export const FileCode = withDefaults(LFileCode);
export const Folder = withDefaults(LFolder);
