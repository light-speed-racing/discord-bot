import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ExecutionContext } from '@nestjs/common';
import { Message } from 'discord.js';
import { MessageMentionsUsername } from '../src/guard/message-mentions-username.guard';

function context(mentionedUsernames: string[], content = ''): ExecutionContext & { getMessage(): Message } {
  const message = {
    author: { username: 'someone-else' },
    content,
    mentions: { users: mentionedUsernames.map((username) => ({ username })) },
  } as unknown as Message;

  return {
    getArgByIndex: () => message,
    getMessage: () => message,
  } as unknown as ExecutionContext & { getMessage(): Message };
}

describe('MessageMentionsUsername', () => {
  const guard = new MessageMentionsUsername('ojk41');

  it('allows messages tagging Ossi regardless of who sent them', () => {
    assert.equal(guard.canActivate(context(['ojk41'])), true);
  });

  it('does not allow messages that only mention another user', () => {
    assert.equal(guard.canActivate(context(['another-user'], 'Ossi is great')), false);
  });

  it('matches tagged usernames case-insensitively', () => {
    assert.equal(guard.canActivate(context(['OJK41'])), true);
  });
});
