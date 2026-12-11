import { tool } from "ai";
import { z } from "zod";
import type { SearchProduct } from "@/lib/ai/types";
import { COLOR_VALUES, MATERIAL_VALUES } from "@/lib/constants/filters";
import { getStockMessage, getStockStatus } from "@/lib/constants/stock";
import { getEffectivePrice, isOnSale } from "@/lib/pricing";
import { AI_SEARCH_PRODUCTS_QUERY } from "@/lib/sanity/queries/products";
import { formatPrice } from "@/lib/utils";
import { sanityFetch } from "@/sanity/lib/live";
import type { AI_SEARCH_PRODUCTS_QUERYResult } from "@/sanity.types";

const productSearchSchema = z.object({
  query: z
    .string()
    .optional()
    .default("")
    .describe(
      "Search term to find products by name, description, or category (e.g., 'oak table', 'leather sofa', 'dining')",
    ),
  category: z
    .string()
    .optional()
    .default("")
    .describe(
      "Filter by category slug (e.g., 'living-room', 'bedroom', 'dining-room', 'office-storage', 'outdoor', 'kids', 'baby', 'lighting-decor', 'youth', 'furniture-sets')",
    ),
  material: z
    .enum(["", ...MATERIAL_VALUES])
    .optional()
    .default("")
    .describe("Filter by material type"),
  color: z
    .enum(["", ...COLOR_VALUES])
    .optional()
    .default("")
    .describe("Filter by color"),
  minPrice: z
    .number()
    .optional()
    .default(0)
    .describe("Minimum price in AUD (e.g., 100)"),
  maxPrice: z
    .number()
    .optional()
    .default(0)
    .describe("Maximum price in AUD (e.g., 500). Use 0 for no maximum."),
});

export const searchProductsTool = tool({
  description:
    "Search for products in the furniture store. Can search by name, description, or category, and filter by material, color, and price range. Returns product details including stock availability.",
  inputSchema: productSearchSchema,
  execute: async ({ query, category, material, color, minPrice, maxPrice }) => {
    console.log("[SearchProducts] Query received:", {
      query,
      category,
      material,
      color,
      minPrice,
      maxPrice,
    });

    try {
      const { data: products } = await sanityFetch({
        query: AI_SEARCH_PRODUCTS_QUERY,
        params: {
          searchQuery: query || "",
          categorySlug: category || "",
          material: material || "",
          color: color || "",
          minPrice: minPrice || 0,
          maxPrice: maxPrice || 0,
        },
      });

      console.log("[SearchProducts] Products found:", products.length);

      if (products.length === 0) {
        return {
          found: false,
          message:
            "No products found matching your criteria. Try different search terms or filters.",
          products: [],
          filters: {
            query,
            category,
            material,
            color,
            minPrice,
            maxPrice,
          },
        };
      }

      // Format the results with stock status for the AI to communicate
      const formattedProducts: SearchProduct[] = (
        products as AI_SEARCH_PRODUCTS_QUERYResult
      ).map((product) => ({
        id: product._id,
        name: product.name ?? null,
        slug: product.slug ?? null,
        description: product.description ?? null,
        // The price checkout charges; listPrice and onSale let the assistant
        // say "on sale, was $X".
        price: product.price == null ? null : getEffectivePrice(product),
        priceFormatted:
          product.price == null
            ? null
            : formatPrice(getEffectivePrice(product)),
        listPrice: product.price ?? null,
        onSale: isOnSale(product),
        category: product.category?.title ?? null,
        categorySlug: product.category?.slug ?? null,
        material: product.material ?? null,
        color: product.color ?? null,
        dimensions: product.dimensions ?? null,
        stockCount: product.stock ?? 0,
        stockStatus: getStockStatus(product.stock),
        stockMessage: getStockMessage(product.stock),
        featured: product.featured ?? false,
        assemblyRequired: product.assemblyRequired ?? false,
        imageUrl: product.image?.asset?.url ?? null,
        productUrl: product.slug ? `/products/${product.slug}` : null,
      }));

      return {
        found: true,
        message: `Found ${products.length} product${products.length === 1 ? "" : "s"} matching your search.`,
        totalResults: products.length,
        products: formattedProducts,
        filters: {
          query,
          category,
          material,
          color,
          minPrice,
          maxPrice,
        },
      };
    } catch (error) {
      console.error("[SearchProducts] Error:", error);
      return {
        found: false,
        message: "An error occurred while searching for products.",
        products: [],
        error: error instanceof Error ? error.message : "Unknown error",
        filters: {
          query,
          category,
          material,
          color,
          minPrice,
          maxPrice,
        },
      };
    }
  },
});
