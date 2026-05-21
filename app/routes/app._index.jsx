import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);

  return {
    shop: session.shop,
  };
};

export default function Index() {
  const { shop } = useLoaderData();

  const storeHandle = shop.replace(".myshopify.com", "");

  const adminBaseUrl = `https://admin.shopify.com/store/${storeHandle}`;

  return (
    <s-page heading="Subscription Books Rotation">
      {/* Overview */}
      <s-section heading="Overview">
        <s-paragraph>
          This app automatically rotates books for Loop Subscription renewal
          orders. The first subscription order keeps the original product, and
          future renewal orders are replaced with the next book from the
          rotation list.
        </s-paragraph>
      </s-section>

      {/* Current Workflow */}
      <s-section heading="Current Workflow">
        <s-ordered-list>
          <s-list-item>Customer buys subscription product</s-list-item>
          <s-list-item>
            Shopify Flow sends order data to this app
          </s-list-item>
          <s-list-item>
            App checks customer rotation metafields
          </s-list-item>
          <s-list-item>
            App edits renewal order with the next book
          </s-list-item>
        </s-ordered-list>
      </s-section>

      {/* Configuration Checklist */}
      <s-section heading="Configuration Checklist">
        <s-unordered-list>
          <s-list-item>Loop subscription plan configured</s-list-item>
          <s-list-item>Shopify Flow connected</s-list-item>
          <s-list-item>Customer metafields created</s-list-item>
          <s-list-item>Book rotation metaobjects created</s-list-item>
          <s-list-item>Vercel production URL connected</s-list-item>
        </s-unordered-list>
      </s-section>

      {/* Important Links */}
      <s-section heading="Important Links">
        <s-stack direction="inline" gap="base">
          <s-button
            href={`${adminBaseUrl}/apps/flow`}
            target="_blank"
            variant="secondary"
          >
            Open Shopify Flow
          </s-button>

          <s-button
            href={`${adminBaseUrl}/content/metaobjects`}
            target="_blank"
            variant="secondary"
          >
            Open Metaobjects
          </s-button>

          <s-button
            href={`${adminBaseUrl}/apps/loop-subscriptions`}
            target="_blank"
            variant="secondary"
          >
            Open Loop Subscriptions
          </s-button>

          <s-button
            href="https://vercel.com/dashboard"
            target="_blank"
            variant="secondary"
          >
            View App Logs
          </s-button>
        </s-stack>
      </s-section>

      {/* Developer Notes */}
      <s-section heading="Developer Notes">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            <s-text tone="subdued">Production API endpoint:</s-text>
          </s-paragraph>

          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <pre style={{ margin: 0 }}>
              <code>/api/book-rotation</code>
            </pre>
          </s-box>

          <s-paragraph>
            <s-text tone="subdued">Required secret header:</s-text>
          </s-paragraph>

          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <pre style={{ margin: 0 }}>
              <code>x-book-rotation-secret</code>
            </pre>
          </s-box>

          <s-paragraph>
            <s-text tone="subdued">Required database:</s-text>
          </s-paragraph>

          <s-paragraph>
            Prisma Postgres in production. SQLite can be used locally.
          </s-paragraph>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};