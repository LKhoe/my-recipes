import { route } from "@/lib/api/route";
import { getLatestShoppingList } from "@/lib/services/shopping-list";

export const GET = route({}, ({ user }) => getLatestShoppingList(user.id));
