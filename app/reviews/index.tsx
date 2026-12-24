import { Redirect } from "expo-router";
import { OrderedReviewList } from "../../components/OrderedReviews";
import { orderedReviewsEnabled } from "../../lib/orderedReviews";

export default function ReviewsScreen() {
  return orderedReviewsEnabled() ? <OrderedReviewList /> : <Redirect href="/(tabs)" />;
}
