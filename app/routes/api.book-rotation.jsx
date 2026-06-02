import { unauthenticated } from "../shopify.server";

// const SHOP_DOMAIN = "rafi-theme.myshopify.com";
const SHOP_DOMAIN = process.env.SHOP_DOMAIN;
const FLOW_SECRET = "my_secret_key_124";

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

function getVariantMetafieldKeys(variantType) {
  return {
    variantTypeKey: `variant_type_${variantType}`,
    currentIndexKey: `current_index_${variantType}`,
  };
}

function getSavedIndexValue(customer, variantType) {
  if (variantType === "buy_2") return customer?.currentIndexBuy2?.value;
  if (variantType === "buy_3") return customer?.currentIndexBuy3?.value;
  return customer?.currentIndexBuy1?.value;
}

async function updateCustomerMetafields({
  admin,
  customerId,
  currentIndex,
  variantType,
}) {
  const { variantTypeKey, currentIndexKey } =
    getVariantMetafieldKeys(variantType);

  const response = await admin.graphql(`
    mutation {
      metafieldsSet(
        metafields: [
          {
            ownerId: "${customerId}"
            namespace: "book_subscription"
            key: "${currentIndexKey}"
            type: "number_integer"
            value: "${currentIndex}"
          },
          {
            ownerId: "${customerId}"
            namespace: "book_subscription"
            key: "${variantTypeKey}"
            type: "single_line_text_field"
            value: "${variantType}"
          },
          {
            ownerId: "${customerId}"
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

  const data = await response.json();
  console.log("CUSTOMER METAFIELDS UPDATE:", JSON.stringify(data, null, 2));

  const errors = data?.data?.metafieldsSet?.userErrors || [];

  if (errors.length) {
    throw new Error(JSON.stringify(errors));
  }

  return data;
}

export async function action({ request }) {
  console.log("BOOK ROTATION API HIT");

  try {
    const secret = request.headers.get("x-book-rotation-secret");

    if (secret !== FLOW_SECRET) {
      return Response.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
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

            currentIndexBuy1: metafield(namespace: "book_subscription", key: "current_index_buy_1") {
              value
            }
            variantTypeBuy1: metafield(namespace: "book_subscription", key: "variant_type_buy_1") {
              value
            }

            currentIndexBuy2: metafield(namespace: "book_subscription", key: "current_index_buy_2") {
              value
            }
            variantTypeBuy2: metafield(namespace: "book_subscription", key: "variant_type_buy_2") {
              value
            }

            currentIndexBuy3: metafield(namespace: "book_subscription", key: "current_index_buy_3") {
              value
            }
            variantTypeBuy3: metafield(namespace: "book_subscription", key: "variant_type_buy_3") {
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
      (item) => item.sellingPlan?.name,
    );

    if (!subscriptionItem) {
      return Response.json({
        success: false,
        error: "No subscription item found",
      });
    }

    const variantType = getVariantType(subscriptionItem.variant?.title);
    const { currentIndexKey, variantTypeKey } =
      getVariantMetafieldKeys(variantType);

    console.log("DETECTED VARIANT TYPE:", {
      variantTitle: subscriptionItem.variant?.title,
      variantType,
      currentIndexKey,
      variantTypeKey,
    });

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
          if (field.key === "active") item.active = field.value === "true";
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
      return entry[`${variantType}_variant`] === currentVariantId;
    });

    const savedIndexValue = getSavedIndexValue(order.customer, variantType);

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
      variantTypeKey,
      currentIndexKey,
      currentIndex,
      savedIndexValue,
      hasExistingIndex,
      initialIndex,
    });

    if (!hasExistingIndex) {
      console.log("FIRST ORDER FOR THIS VARIANT TYPE. Saving only.");

      await updateCustomerMetafields({
        admin,
        customerId: order.customer.id,
        currentIndex,
        variantType,
      });

      return Response.json({
        success: true,
        mode: "first_order_for_variant_type_saved_only",
        order: order.name,
        variantType,
        variantTypeKey,
        currentIndexKey,
        currentIndex,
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

    if (currentVariantId === nextVariantId) {
      console.log("SAME VARIANT ON ORDER. Updating index only.", {
        order: order.name,
        previousIndex: currentIndex,
        newIndex: selectedIndex,
        variantType,
        currentIndexKey,
      });

      await updateCustomerMetafields({
        admin,
        customerId: order.customer.id,
        currentIndex: selectedIndex,
        variantType,
      });

      return Response.json({
        success: true,
        mode: "same_variant_skipped_order_edit",
        message: "Same variant already on order. Customer index updated.",
        order: order.name,
        previousIndex: currentIndex,
        newIndex: selectedIndex,
        variantType,
        variantTypeKey,
        currentIndexKey,
      });
    }

    console.log("RENEWAL ORDER DETECTED. Replacing item:", {
      order: order.name,
      removeLineItem: subscriptionItem.id,
      addVariant: nextVariantId,
      selectedBook: selectedEntry.displayName,
      selectedIndex,
      variantType,
      currentIndexKey,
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
                title
                variant {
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
      return Response.json({ success: false, error: beginErrors });
    }

    const calculatedOrder = beginData.data.orderEditBegin.calculatedOrder;
    const calculatedOrderId = calculatedOrder.id;

    const calculatedLineItem = calculatedOrder.lineItems.nodes.find(
      (item) => item.variant?.id === subscriptionItem.variant.id,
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
      return Response.json({ success: false, error: removeErrors });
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
      return Response.json({ success: false, error: addErrors });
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
      return Response.json({ success: false, error: commitErrors });
    }

    await updateCustomerMetafields({
      admin,
      customerId: order.customer.id,
      currentIndex: selectedIndex,
      variantType,
    });

    console.log("SUCCESS RESULT:", {
      order: order.name,
      previousIndex: currentIndex,
      newIndex: selectedIndex,
      variantType,
      variantTypeKey,
      currentIndexKey,
      addedVariantId: nextVariantId,
      selectedBook: selectedEntry.displayName,
    });

    return Response.json({
      success: true,
      mode: "renewal_replaced",
      order: order.name,
      previousIndex: currentIndex,
      newIndex: selectedIndex,
      variantType,
      variantTypeKey,
      currentIndexKey,
      addedVariantId: nextVariantId,
      selectedBook: selectedEntry.displayName,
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
