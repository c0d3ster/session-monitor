import type { Live } from './transcripts'

// The folders above a chat's, split on either slash. A worktree Claude Code made
// (<repo>/.claude/worktrees/<name>) counts as its repo.
const partsOf = (cwd: string): string[] =>
  cwd
    .replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '')
    .split(/[\\/]/)
    .filter(part => part.length > 0)

export const folderName = (cwd: string): string => partsOf(cwd).slice(-1)[0] || cwd

// A chat's folder, then each one above it: the first with a .git is its repo
export function checkoutsAbove(cwd: string): string[] {
  const root = /^[\\/]/.test(cwd) ? '/' : ''
  const parts = partsOf(cwd)
  return parts.map((_part, i) => root + parts.slice(0, parts.length - i).join('/'))
}

export type FolderGroup = { key: string; label: string; chats: Live[] }

// The chats by folder, newest chat first, and the folders by their newest chat.
// Two folders with one name show their parent too.
export function byFolder(chats: Live[]): FolderGroup[] {
  const groups: FolderGroup[] = []
  chats
    .slice()
    .sort((a, b) => b.startedAt - a.startedAt)
    .forEach(chat => {
      const key = partsOf(chat.cwd).join('/').toLowerCase()
      const group = groups.filter(g => g.key === key)[0]
      if (group) group.chats.push(chat)
      else groups.push({ key, label: folderName(chat.cwd) || 'no folder', chats: [chat] })
    })
  return groups.map(g => {
    const twin = groups.some(other => other !== g && other.label.toLowerCase() === g.label.toLowerCase())
    const first = g.chats[0]
    return twin && first ? Object.assign({}, g, { label: partsOf(first.cwd).slice(-2).join('/') }) : g
  })
}

// The words after a slash command, such as `nightlight` in `/review-prs nightlight`.
// A skill's prompt can arrive expanded, with those words in <command-args>.
export const commandWords = (prompt: string): string[] => {
  const expanded = /<command-args>([^<]*)/.exec(prompt)
  const args = expanded ? expanded[1] || '' : /^\/\S+\s+(.*)/.exec(prompt.trim())?.[1] || ''
  return args.trim().split(/\s+/).filter(Boolean).slice(0, 5)
}

// A generated title with its repo in front, less a repo name it already opens with
export function repoTitle(repo: string, title: string): string {
  const opens = title.toLowerCase().indexOf(repo.toLowerCase()) === 0 && !/^[a-z0-9]/i.test(title.slice(repo.length))
  const rest = opens ? title.slice(repo.length).replace(/^[\s:·-]+/, '') : title
  return rest ? repo + ': ' + rest : repo
}
