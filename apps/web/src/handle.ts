import type { UserDto } from "@postbox/shared";

/** How to show who someone is: @username, or a masked email for people who haven't picked one. */
export function handleOf(user: UserDto): string {
  if (user.username) return `@${user.username}`;
  return user.email ?? user.emailHint ?? "invited";
}
