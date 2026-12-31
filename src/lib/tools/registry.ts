import { listGmailLabels } from './list-labels'
import { readMessages } from './read-messages'
import { searchEmails } from './search-emails'
import { sendEmailTool } from './send-email'
import { suggestSearchesTool } from './suggest-searches'
import { summarizeEmailsTool } from './summarize-emails'
import { syncMailbox } from './sync-mailbox'
import { trashEmailsTool } from './trash-emails'
import type { Tool } from './types'
import { githubListRepos } from './github-list-repos'
import { githubListEvents } from './github-list-events'
import { githubListBranches } from './github-list-branches'
import { slackListChannels } from './slack-list-channels'
import { slackSearchMessages } from './slack-search-messages'
import { slackGetMessage } from './slack-get-message'
import { slackSendMessage } from './slack-send-message'
import { slackSuggestSearches } from './slack-suggest-searches'

export const TOOLS: ReadonlyMap<string, Tool> = new Map(
  ([
    searchEmails,
    readMessages,
    listGmailLabels,
    summarizeEmailsTool,
    suggestSearchesTool,
    sendEmailTool,
    trashEmailsTool,
    syncMailbox,
    githubListRepos,
    githubListEvents,
    githubListBranches,
    slackListChannels,
    slackSearchMessages,
    slackGetMessage,
    slackSendMessage,
    slackSuggestSearches,
  ] as Tool[]).map((tool) => [tool.name, tool]),
)
