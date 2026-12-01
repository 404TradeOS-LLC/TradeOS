import { PageHeader } from "@/components/shared/page-header";
import { getProject, listCustomers } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { EditProjectForm } from "../edit-form";

export default async function ProjectEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = await getSessionToken();
  const [project, customers] = await Promise.all([
    getProject(token ?? "", id),
    listCustomers(token ?? ""),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Edit project"
        description={`Update the name, work type, site address, scope, and linked customer for ${project.name}.`}
        breadcrumbs={[
          { label: "Projects", href: "/projects" },
          { label: project.name, href: `/projects/${project.id}` },
          { label: "Edit project" },
        ]}
      />
      <div className="max-w-2xl">
        <EditProjectForm project={project} customers={customers} />
      </div>
    </div>
  );
}
