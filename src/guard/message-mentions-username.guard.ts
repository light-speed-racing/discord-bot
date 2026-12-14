import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Message } from 'discord.js';

interface DiscordExecutionContext extends ExecutionContext {
  getMessage(): Message;
}

export class MessageMentionsUsername implements CanActivate {
  private readonly usernames: string[];

  constructor(...usernames: string[]) {
    this.usernames = usernames.map((username) => username.toLowerCase());
  }

  canActivate(context: DiscordExecutionContext): boolean {
    const message = context.getArgByIndex<Message>(0);

    return message.mentions.users.some((user) => this.usernames.includes(user.username.toLowerCase()));
  }
}
