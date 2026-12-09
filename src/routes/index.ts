import notificationRoutes from "../modules/notification/notification.routes";
import { Router } from "express";
import healthRoutes from "../modules/health/health.routes";
import versionRoutes from "../modules/version/version.routes";
import authRoutes from "../modules/auth/auth.routes";
import adminDashboardRoutes from "../modules/adminDashboard/adminDashboard.routes";
import adminUsersRoutes from "../modules/adminDashboard/adminUsers.routes";
import mediaRoutes from "../modules/media/media.routes";
import categoryRoutes from "../modules/category/category.routes";
import collectionRoutes from "../modules/collection/collection.routes";
import brandRoutes from "../modules/brand/brand.routes";
import productRoutes from "../modules/product/product.routes";
import productPublicRoutes from "../modules/product/productPublic.routes";
import categoryPublicRoutes from "../modules/category/categoryPublic.routes";
import collectionPublicRoutes from "../modules/collection/collectionPublic.routes";
import brandPublicRoutes from "../modules/brand/brandPublic.routes";
import interactionRoutes from "../modules/interaction/interaction.routes";
import customerNotificationRoutes from "../modules/customerNotification/customerNotification.routes";
import wishlistRoutes from "../modules/wishlist/wishlist.routes";
import addressRoutes from "../modules/address/address.routes";
import checkoutRoutes from "../modules/checkout/checkout.routes";
import cartPackRoutes from "../modules/checkout/cartPack.routes";
import couponRoutes from "../modules/coupon/coupon.routes";
import adminCouponRoutes from "../modules/coupon/adminCoupon.routes";
import offerRoutes from "../modules/offer/offer.routes";
import adminOfferRoutes from "../modules/offer/adminOffer.routes";
import adminInstagramPostRoutes from "../modules/instagramPost/instagramPost.routes";
import adminYouTubeVideoRoutes from "../modules/youtubeVideo/youtubeVideo.routes";
import adminSeoRoutes from "../modules/seoContent/seoContent.routes";
import seoContentPublicRoutes from "../modules/seoContent/seoContentPublic.routes";
import adminPopupRoutes from "../modules/popup/popup.routes";
import popupPublicRoutes from "../modules/popup/popupPublic.routes";
import orderRoutes from "../modules/order/order.routes";
import adminOrderRoutes from "../modules/order/adminOrder.routes";
import paymentRoutes from "../modules/payment/payment.routes";
import adminBlogRoutes from "../modules/blog/blog.routes";
import adminBlogCategoryRoutes from "../modules/blog/blogCategory.routes";
import adminBlogTagRoutes from "../modules/blog/blogTag.routes";
import blogPublicRoutes from "../modules/blog/blogPublic.routes";
import adminInquiryRoutes from "../modules/inquiry/inquiry.routes";
import inquiryPublicRoutes from "../modules/inquiry/inquiryPublic.routes";
import adminSettingsRoutes from "../modules/settings/settings.routes";
import settingsPublicRoutes from "../modules/settings/settingsPublic.routes";
import whatsappRoutes from "../modules/whatsapp/whatsapp.routes";
import locationRoutes from "../modules/location/location.routes";
import adminCampaignRoutes from "../modules/campaign/campaign.routes";
import campaignPublicRoutes from "../modules/campaign/campaignPublic.routes";
import { publicCache } from "../common/middleware";

const router = Router();

router.use("/health", healthRoutes);
router.use("/version", versionRoutes);
router.use("/auth", authRoutes);
router.use("/admin/users", adminUsersRoutes);
router.use("/admin/media", mediaRoutes);
router.use("/admin/categories", categoryRoutes);
router.use("/admin/collections", collectionRoutes);
router.use("/admin/brands", brandRoutes);
// Mounted before adminDashboardRoutes (which still owns the generic
// "/admin/*" prefix for the dashboard/orders dummy endpoints) so the real
// product routes take precedence over anything adminDashboardRoutes might
// also define at "/products" — see adminDashboard.routes.ts, which no
// longer defines one, but the ordering is what makes that safe either way.
router.use("/admin/products", productRoutes);
// Same ordering rule as /admin/products above: adminDashboardRoutes still
// defines a generic "/orders" of its own, so the real order routes must be
// mounted first to win the match.
router.use("/admin/orders", adminOrderRoutes);
// Same ordering rule as /admin/products and /admin/orders above — mounted
// before the generic "/admin" dashboard router so these win the match.
router.use("/admin/blogs", adminBlogRoutes);
router.use("/admin/blog-categories", adminBlogCategoryRoutes);
router.use("/admin/blog-tags", adminBlogTagRoutes);
router.use("/admin/inquiries", adminInquiryRoutes);
router.use("/admin/notifications", notificationRoutes);
// Same ordering rule as the admin routers above — mounted before the generic
// "/admin" dashboard router so it wins the match.
router.use("/admin/settings", adminSettingsRoutes);
// Same ordering rule as the admin routers above — mounted before the generic
// "/admin" dashboard router so it wins the match.
router.use("/admin/coupons", adminCouponRoutes);
router.use("/admin/offers", adminOfferRoutes);
// Same ordering rule as the admin routers above — mounted before the generic
// "/admin" dashboard router so it wins the match.
router.use("/admin/instagram-posts", adminInstagramPostRoutes);
router.use("/admin/youtube-videos", adminYouTubeVideoRoutes);
router.use("/admin/popups", adminPopupRoutes);
router.use("/admin/seo", adminSeoRoutes);
router.use("/admin/campaign-leads", adminCampaignRoutes);
router.use("/admin", adminDashboardRoutes);

// Public, unauthenticated customer-facing catalog routes — separate DTOs
// and route surface from the /admin/* CRUD routes above, sharing the same
// underlying service layer (see product.service.ts's "Public catalog"
// section). Spec §3/§48/§49.
// `publicCache` marks the GET responses on these unauthenticated catalog
// routes as CDN/browser-cacheable (see the middleware). Not applied to
// /inquiries — those are POST-only form submissions, nothing to cache.
// Pack recommendation is advisory-only (no stock/order mutation) and must
// work for anonymous shoppers too, so it lives alongside the other
// unauthenticated catalog routes rather than under the authenticated
// /checkout router below (decision #6, checkout.pack plan).
// Private, per-user behavioural tracking (consent-gated). Mounted at the
// root because it owns both /interactions and /me/*; every route inside is
// behind requireAuth.
router.use("/", interactionRoutes);
// Customer-facing order-update notifications (derived from order status history).
router.use("/notifications", customerNotificationRoutes);
router.use("/cart", cartPackRoutes);
router.use("/products", publicCache, productPublicRoutes);
router.use("/categories", publicCache, categoryPublicRoutes);
router.use("/collections", publicCache, collectionPublicRoutes);
router.use("/brands", publicCache, brandPublicRoutes);
router.use("/blogs", publicCache, blogPublicRoutes);
router.use("/inquiries", inquiryPublicRoutes);
router.use("/settings", publicCache, settingsPublicRoutes);
router.use("/page-content", publicCache, seoContentPublicRoutes);
// Live storefront popups. Sets its own short Cache-Control (not publicCache,
// whose stale-while-revalidate would delay pausing/expiring a popup).
router.use("/popups", popupPublicRoutes);
// Storefront "detect / choose your delivery area" geocoding proxy. Applies
// its own per-route cache headers (search is cacheable, reverse/ip are not),
// so no publicCache wrapper here.
router.use("/location", locationRoutes);
// UTM campaign attribution: anonymous visit capture plus the logged-in claim
// that links a browser's visits to an account (see campaignPublic.routes.ts).
router.use("/campaign", campaignPublicRoutes);
// Requires requireAuth per-route (see wishlist.routes.ts) — a logged-in
// user's own wishlist, not part of the unauthenticated catalog surface
// above, but still a "/api/*" (not "/api/admin/*") customer-facing route.
router.use("/wishlist", wishlistRoutes);
// The rest of the logged-in customer surface — address book, checkout, order
// history, and the Razorpay callbacks. Each router applies requireAuth
// itself (see each *.routes.ts), except the Razorpay webhook, which is
// authenticated by HMAC signature instead of a session cookie.
router.use("/addresses", addressRoutes);
router.use("/checkout", checkoutRoutes);
// Coupon validation (POST /coupons/validate) — logged-in customers only,
// applies requireAuth itself. Admin coupon CRUD is a separate router under
// /admin/coupons.
router.use("/coupons", couponRoutes);
// Public read-only list of live BOGO offers (storefront badges). Admin CRUD is
// under /admin/offers.
router.use("/offers", offerRoutes);
router.use("/orders", orderRoutes);
router.use("/payments", paymentRoutes);
router.use("/whatsapp", whatsappRoutes);

export default router;
