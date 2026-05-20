import { unauthenticated } from "../shopify.server";

const SHOP_DOMAIN = "rafi-theme.myshopify.com";
const FLOW_SECRET = "my_secret_key_123";

function getOrderGid(orderId) {
  if (!orderId) return null;
  if (String(orderId).startsWith("gid://")) return orderId;
  return `gid://shopify/Order/${orderId}`;
}

function getVariantType(title = "") {
  const lower = title.toLowerCase();
  if (lower.includes("buy 2")) return "buy_2";
  if (lower.includes("buy 3")) return "buy_3";
  return "buy_1";
}

export async function action({ request }) {
  console.log("BOOK ROTATION API HIT");

  try {
    const secret = request.headers.get("x-book-rotation-secret");

    if (secret !== FLOW_SECRET) {
      return Response.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await request.json();
    console.log("FLOW BODY:", body);

    const orderGid = getOrderGid(body.order_id);
    const { admin } = await unauthenticated.admin(SHOP_DOMAIN);

    const orderResponse = await admin.graphql(`
      query {
        order(id: "${orderGid}") {
          id
          name
          customer {
            id
            currentIndex: metafield(namespace: "book_subscription", key: "current_index") {
              value
            }
            variantType: metafield(namespace: "book_subscription", key: "variant_type") {
              value
            }
            rotationMode: metafield(namespace: "book_subscription", key: "mode") {
              value
            }
          }
          lineItems(first: 50) {
            nodes {
              id
              title
              quantity
              sellingPlan {
                name
              }
              variant {
                id
                title
              }
            }
          }
        }
      }
    `);

    const orderData = await orderResponse.json();
    console.log("ORDER DATA:", JSON.stringify(orderData, null, 2));

    const order = orderData?.data?.order;

    if (!order) {
      return Response.json({ success: false, error: "Order not found" });
    }

    if (!order.customer?.id) {
      return Response.json({ success: false, error: "No customer found" });
    }

    const subscriptionItem = order.lineItems.nodes.find(
      (item) => item.sellingPlan?.name
    );

    if (!subscriptionItem) {
      return Response.json({
        success: false,
        error: "No subscription item found",
      });
    }

    const variantType =
      order.customer?.variantType?.value ||
      getVariantType(subscriptionItem.variant?.title);

    const metaobjectResponse = await admin.graphql(`
      query {
        metaobjects(type: "book_subscription_rotation", first: 100) {
          nodes {
            id
            displayName
            fields {
              key
              value
              reference {
                ... on ProductVariant {
                  id
                  title
                }
              }
            }
          }
        }
      }
    `);

    const metaobjectData = await metaobjectResponse.json();
    console.log("METAOBJECT DATA:", JSON.stringify(metaobjectData, null, 2));

    const entries = metaobjectData.data.metaobjects.nodes
      .map((entry) => {
        const item = {
          id: entry.id,
          displayName: entry.displayName,
          active: true,
          sortOrder: 999,
          buy_1_variant: null,
          buy_2_variant: null,
          buy_3_variant: null,
        };

        entry.fields.forEach((field) => {
          if (field.key === "active") {
            item.active = field.value === "true";
          }

          if (field.key === "sort_order") {
            item.sortOrder = Number(field.value || 999);
          }

          if (field.key === "buy_1_variant") {
            item.buy_1_variant = field.reference?.id;
          }

          if (field.key === "buy_2_variant") {
            item.buy_2_variant = field.reference?.id;
          }

          if (field.key === "buy_3_variant") {
            item.buy_3_variant = field.reference?.id;
          }
        });

        return item;
      })
      .filter((item) => item.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    console.log("ROTATION ENTRIES:", entries);

    if (!entries.length) {
      return Response.json({
        success: false,
        error: "No active book rotation entries found",
      });
    }

    const currentVariantId = subscriptionItem.variant.id;

    const initialIndex = entries.findIndex((entry) => {
      return (
        entry.buy_1_variant === currentVariantId ||
        entry.buy_2_variant === currentVariantId ||
        entry.buy_3_variant === currentVariantId
      );
    });

    const savedIndexValue = order.customer?.currentIndex?.value;

    const hasExistingIndex =
      savedIndexValue !== null &&
      savedIndexValue !== undefined &&
      savedIndexValue !== "";

    const currentIndex = hasExistingIndex
      ? Number(savedIndexValue)
      : initialIndex >= 0
        ? initialIndex
        : 0;

    console.log("CURRENT STATE:", {
      order: order.name,
      variantType,
      currentIndex,
      hasExistingIndex,
      initialIndex,
    });

    if (!hasExistingIndex) {
      console.log("FIRST ORDER DETECTED. Saving metafields only.");

      const firstMetafieldResponse = await admin.graphql(`
        mutation {
          metafieldsSet(
            metafields: [
              {
                ownerId: "${order.customer.id}"
                namespace: "book_subscription"
                key: "current_index"
                type: "number_integer"
                value: "${currentIndex}"
              },
              {
                ownerId: "${order.customer.id}"
                namespace: "book_subscription"
                key: "variant_type"
                type: "single_line_text_field"
                value: "${variantType}"
              },
              {
                ownerId: "${order.customer.id}"
                namespace: "book_subscription"
                key: "mode"
                type: "single_line_text_field"
                value: "restart"
              }
            ]
          ) {
            metafields {
              key
              value
            }
            userErrors {
              field
              message
            }
          }
        }
      `);

      const firstMetafieldData = await firstMetafieldResponse.json();
      console.log(
        "FIRST METAFIELD DATA:",
        JSON.stringify(firstMetafieldData, null, 2)
      );

      const firstErrors =
        firstMetafieldData.data.metafieldsSet.userErrors;

      if (firstErrors.length) {
        return Response.json({
          success: false,
          error: firstErrors,
        });
      }

      return Response.json({
        success: true,
        mode: "first_order_saved_only",
        order: order.name,
        currentIndex,
        variantType,
      });
    }

    let selectedIndex = currentIndex + 1;

    if (selectedIndex >= entries.length) {
      selectedIndex = 0;
    }

    const selectedEntry = entries[selectedIndex];
    const nextVariantId = selectedEntry[`${variantType}_variant`];

    if (!nextVariantId) {
      return Response.json({
        success: false,
        error: `No variant found for ${variantType}`,
      });
    }

    console.log("RENEWAL ORDER DETECTED. Replacing item:", {
      order: order.name,
      removeLineItem: subscriptionItem.id,
      addVariant: nextVariantId,
      selectedBook: selectedEntry.displayName,
      selectedIndex,
    });

    const beginResponse = await admin.graphql(`
      mutation {
        orderEditBegin(id: "${order.id}") {
          calculatedOrder {
            id
            lineItems(first: 50) {
              nodes {
                id
                quantity
                originalLineItem {
                  id
                }
              }
            }
          }
          userErrors {
            field
            message
          }
        }
      }
    `);

    const beginData = await beginResponse.json();
    console.log("BEGIN ORDER EDIT DATA:", JSON.stringify(beginData, null, 2));

    const beginErrors = beginData.data.orderEditBegin.userErrors;

    if (beginErrors.length) {
      return Response.json({
        success: false,
        error: beginErrors,
      });
    }

    const calculatedOrder = beginData.data.orderEditBegin.calculatedOrder;
    const calculatedOrderId = calculatedOrder.id;

    const calculatedLineItem = calculatedOrder.lineItems.nodes.find(
      (item) => item.originalLineItem?.id === subscriptionItem.id
    );

    if (!calculatedLineItem) {
      return Response.json({
        success: false,
        error: "Could not find calculated line item to remove",
      });
    }

    const removeResponse = await admin.graphql(`
      mutation {
        orderEditSetQuantity(
          id: "${calculatedOrderId}"
          lineItemId: "${calculatedLineItem.id}"
          quantity: 0
        ) {
          calculatedOrder {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `);

    const removeData = await removeResponse.json();
    console.log("REMOVE DATA:", JSON.stringify(removeData, null, 2));

    const removeErrors = removeData.data.orderEditSetQuantity.userErrors;

    if (removeErrors.length) {
      return Response.json({
        success: false,
        error: removeErrors,
      });
    }

    const addResponse = await admin.graphql(`
      mutation {
        orderEditAddVariant(
          id: "${calculatedOrderId}"
          variantId: "${nextVariantId}"
          quantity: ${subscriptionItem.quantity}
        ) {
          calculatedLineItem {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `);

    const addData = await addResponse.json();
    console.log("ADD DATA:", JSON.stringify(addData, null, 2));

    const addErrors = addData.data.orderEditAddVariant.userErrors;

    if (addErrors.length) {
      return Response.json({
        success: false,
        error: addErrors,
      });
    }

    const commitResponse = await admin.graphql(`
      mutation {
        orderEditCommit(
          id: "${calculatedOrderId}"
          notifyCustomer: false
          staffNote: "Subscription book rotated automatically"
        ) {
          order {
            id
            name
          }
          userErrors {
            field
            message
          }
        }
      }
    `);

    const commitData = await commitResponse.json();
    console.log("COMMIT DATA:", JSON.stringify(commitData, null, 2));

    const commitErrors = commitData.data.orderEditCommit.userErrors;

    if (commitErrors.length) {
      return Response.json({
        success: false,
        error: commitErrors,
      });
    }

    const metafieldResponse = await admin.graphql(`
      mutation {
        metafieldsSet(
          metafields: [
            {
              ownerId: "${order.customer.id}"
              namespace: "book_subscription"
              key: "current_index"
              type: "number_integer"
              value: "${selectedIndex}"
            },
            {
              ownerId: "${order.customer.id}"
              namespace: "book_subscription"
              key: "variant_type"
              type: "single_line_text_field"
              value: "${variantType}"
            },
            {
              ownerId: "${order.customer.id}"
              namespace: "book_subscription"
              key: "mode"
              type: "single_line_text_field"
              value: "restart"
            }
          ]
        ) {
          metafields {
            key
            value
          }
          userErrors {
            field
            message
          }
        }
      }
    `);

    const metafieldData = await metafieldResponse.json();
    console.log("METAFIELD DATA:", JSON.stringify(metafieldData, null, 2));

    const metafieldErrors = metafieldData.data.metafieldsSet.userErrors;

    if (metafieldErrors.length) {
      return Response.json({
        success: false,
        error: metafieldErrors,
      });
    }

    console.log("SUCCESS RESULT:", {
      order: order.name,
      previousIndex: currentIndex,
      newIndex: selectedIndex,
      addedVariantId: nextVariantId,
      selectedBook: selectedEntry.displayName,
      variantType,
    });

    return Response.json({
      success: true,
      mode: "renewal_replaced",
      order: order.name,
      previousIndex: currentIndex,
      newIndex: selectedIndex,
      addedVariantId: nextVariantId,
      selectedBook: selectedEntry.displayName,
      variantType,
    });
  } catch (error) {
    console.error("BOOK ROTATION ERROR:", error);

    return Response.json({
      success: false,
      error: error.message,
      stack: String(error),
    });
  }
}

export async function loader() {
  return Response.json({
    success: false,
    message: "Use POST request only.",
  });
}