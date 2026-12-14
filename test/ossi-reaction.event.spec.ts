import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Message } from 'discord.js';
import { OssiReactionEvent } from '../src/user-said/ossi-reaction.event';

describe('OssiReactionEvent', () => {
  it('adds one standard love or crush reaction', async () => {
    const reactions: string[] = [];
    const message = {
      react: async (reaction: string) => {
        reactions.push(reaction);
      },
    } as unknown as Message;

    await new OssiReactionEvent().reactToOssiTag(message);

    assert.equal(reactions.length, 1);
    assert.ok(['❤️', '💕', '😍', '🥰', '💘', '💖'].includes(reactions[0]));
  });
});
