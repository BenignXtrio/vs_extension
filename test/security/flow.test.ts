import test from 'node:test'
import assert from 'node:assert/strict'
import { FlowRecorder } from '../../src/agent/flow'

test('flow recorder resolves approvals and closes active steps when stopped', () => {
  const recorder = new FlowRecorder()
  const thought = recorder.start('thought', 'Thinking…')
  const command = recorder.start('run', 'Run command', 'npm test')

  recorder.update(thought, 'done')
  recorder.update(command, 'waiting')
  assert.equal(recorder.flow.steps[1].status, 'waiting')

  recorder.update(command, 'running')
  assert.equal(recorder.flow.steps[1].status, 'running')
  recorder.close('stopped', 'stopped', 'Stopped.')

  assert.equal(recorder.flow.status, 'stopped')
  assert.equal(recorder.flow.closing?.text, 'Stopped.')
  assert.ok(recorder.flow.steps.every((step) => !['running', 'waiting'].includes(step.status)))
  assert.equal(recorder.start('search', 'Search'), undefined)
})

test('flow recorder redacts sensitive values from displayed details and summaries', () => {
  const recorder = new FlowRecorder()
  const step = recorder.start('read', 'Read file', 'token=ghp_abcdefghijklmnopqrstuvwxyz0123456789')

  assert.equal(recorder.flow.steps[0].detail, 'token=[REDACTED]')
  recorder.close('done', 'summary', 'Used ghp_abcdefghijklmnopqrstuvwxyz0123456789')
  assert.equal(recorder.flow.closing?.text, 'Used [REDACTED]')
  recorder.update(step, 'done')
  assert.equal(recorder.flow.steps[0].status, 'done')
})
