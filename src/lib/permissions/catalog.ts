export const PERMISSIONS = {
  'gmail.connect': 'Connect a Gmail account',
  'gmail.disconnect': 'Disconnect a Gmail account',
  'gmail.connections.read': 'See which Gmail accounts are connected',
  'gmail.messages.search': 'Search your mailbox',
  'gmail.messages.read': 'Read email content',
  'gmail.labels.read': 'Read your labels',
  'gmail.messages.send': 'Send email as you',
  'gmail.messages.trash': 'Move emails to Trash',
  'gmail.mailbox.sync': 'Sync your mailbox',
  'gmail.ai.process': 'Send email content to OpenAI',
  'github.connect': 'Connect GitHub',
  'github.disconnect': 'Disconnect GitHub',
  'github.connections.read': 'See your GitHub connection',
  'github.repos.read': 'Read your repository list',
  'github.events.read': 'Read your push events',
  'slack.connect': 'Connect Slack',
  'slack.disconnect': 'Disconnect Slack',
  'slack.connections.read': 'See your Slack connection',
  'slack.channels.read': 'Read your channel list',
  'slack.messages.read': 'Read Slack messages',
  'slack.messages.send': 'Post to Slack as you',
  'slack.ai.process': 'Send Slack content to OpenAI',
  'slack.users.read': 'Read Slack workspace users',
  'slack.channels.manage': 'Create or archive Slack channels',
  'slack.scheduled_messages.manage': 'Manage Slack scheduled messages',
  'slack.reactions.write': 'Add Slack reactions',
} as const

export type Permission = keyof typeof PERMISSIONS

export const isPermission = (value: string): value is Permission =>
  Object.hasOwn(PERMISSIONS, value)

export const DEFAULT_GRANTS: Record<'gmail' | 'github' | 'slack', Permission[]> = {
  gmail: [
    'gmail.connect',
    'gmail.disconnect',
    'gmail.connections.read',
    'gmail.messages.search',
    'gmail.messages.read',
    'gmail.labels.read',
    'gmail.mailbox.sync',
  ],
  github: [
    'github.connect',
    'github.disconnect',
    'github.connections.read',
    'github.repos.read',
    'github.events.read',
  ],
  slack: [
    'slack.connect',
    'slack.disconnect',
    'slack.connections.read',
    'slack.channels.read',
    'slack.messages.read',
  ],
}
