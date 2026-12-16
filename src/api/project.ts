import { http, USE_LOCAL } from './http'
import * as local from './local'
import type { ListResult, ProjectRecord } from './types'

export async function listProjects(keyword = ''): Promise<ListResult> {
  if (USE_LOCAL) {
    const rows = local.listProjects(keyword)
    return { rows, total: rows.length }
  }
  const result = await http<{ items: ProjectRecord[]; total: number }>({
    url: `/pmPage/projects?page=1&size=200&name=${encodeURIComponent(keyword)}`
  })
  return { rows: result.items, total: result.total }
}

export async function getProject(id: string): Promise<ProjectRecord> {
  if (USE_LOCAL) {
    const record = local.getProject(id)
    if (!record) throw new Error('项目不存在')
    return record
  }
  return http<ProjectRecord>({ url: `/pmPage/projects/${id}` })
}

export async function saveProject(record: ProjectRecord): Promise<ProjectRecord> {
  if (USE_LOCAL) return local.saveProject(record)
  const method = record.id ? 'PUT' : 'POST'
  const url = record.id ? `/pmPage/projects/${record.id}` : '/pmPage/projects'
  return http<ProjectRecord>({ method, url, body: record })
}

export async function deleteProject(id: string): Promise<void> {
  if (USE_LOCAL) {
    local.deleteProject(id)
    return
  }
  await http<void>({ method: 'DELETE', url: `/pmPage/projects/${id}` })
}
