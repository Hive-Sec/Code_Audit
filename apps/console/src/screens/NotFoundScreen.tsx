import { Link } from "react-router";
import { en } from "../i18n/en";

export default function NotFoundScreen() {
  const { Card } = window.HiveUI;
  return (
    <Card title={en.notFound.title}>
      <p>{en.notFound.body}</p>
      <Link to="/projects">{en.notFound.back}</Link>
    </Card>
  );
}
