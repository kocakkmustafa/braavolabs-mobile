import { Redirect, useLocalSearchParams } from "expo-router";
import { OrderedReviewPage } from "../../components/OrderedReviews";
import { orderedReviewsEnabled } from "../../lib/orderedReviews";

export default function ReviewScreen() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  if (!orderedReviewsEnabled() || typeof runId !== "string") return <Redirect href="/(tabs)" />;
  return <OrderedReviewPage key={runId} runId={runId} />;
}
