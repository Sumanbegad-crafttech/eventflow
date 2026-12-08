import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  await db.$transaction(async (tx) => {
    if (session) {
      await tx.session.deleteMany({ where: { shop } });
    }
    await tx.shop.updateMany({
      where: { shopDomain: shop },
      data: { uninstalledAt: new Date() },
    });
  });

  return new Response();
};
