import { On } from '@discord-nestjs/core';
import { Injectable, UseGuards } from '@nestjs/common';
import { Message } from 'discord.js';
import sample from 'lodash.sample';
import { MessageMentionsUsername } from 'src/guard/message-mentions-username.guard';

@Injectable()
export class OssiReactionEvent {
  @On('messageCreate')
  @UseGuards(new MessageMentionsUsername('ojk41'))
  async reactToOssiTag(message: Message): Promise<void> {
    const reaction = sample(['❤️', '💕', '😍', '🥰', '💘', '💖']);

    if (reaction) {
      await message.react(reaction);
    }
  }
}
