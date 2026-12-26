import { Soup } from "lucide-react";

export function mealScrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

export function MealHeading() {
  return (
    <section className="hero meal-heading">
      <h1 aria-label="今天吃什么？">
        <span aria-hidden="true" className="meal-letters">
          <span>今</span><span>天</span>
          <span className="hero-red"><span>吃</span><span>什</span><span>么</span></span>
          <span>？</span>
        </span>
        <span className="hero-spark" aria-hidden="true">✳</span>
      </h1>
    </section>
  );
}

export function BowlLoader() {
  return (
    <span className="bowl-loader" aria-hidden="true">
      <Soup strokeWidth={1.7} />
      <span className="rice-orbit"><i /><i /><i /></span>
    </span>
  );
}
