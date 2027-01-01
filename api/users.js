var express = require('express');
var router = express.Router();

const mongodb = require('../controller/connectMongodb')
const userDao = require('../controller/userDao')

// ---------------------------------------------------------------------------
// 参数校验
// ---------------------------------------------------------------------------

const EMAIL_REG = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NAME_MAX_LENGTH = 50
const AGE_MIN = 0
const AGE_MAX = 150
const PAGE_SIZE_MAX = 100
const PAGE_SIZE_DEFAULT = 10

// 生成带状态码的业务错误，由下方的统一错误处理返回给调用方
function createError (status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

// 去掉首尾空格；非字符串原样返回，由调用方判断类型
function trimIfString (value) {
  return typeof value === 'string' ? value.trim() : value
}

// 解析年龄：允许数字或数字字符串（表单提交时是字符串），其余视为不合法
function parseAge (value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value)
  return NaN
}

// 校验用户字段
// partial 为 false 时按“新增”校验，name、age 必填；为 true 时按“修改”校验，只检查传了的字段
// email 选填：留空时新增不写入该字段、编辑时清空原邮箱；非空时需满足格式校验且全库唯一
// 校验通过返回 { value }，否则返回 { errors }
function validateUser (body, { partial = false } = {}) {
  const errors = []
  const value = {}
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined

  if (has('name')) {
    const name = trimIfString(body.name)
    if (typeof name !== 'string' || name.length === 0) {
      errors.push('name 必须是非空字符串')
    } else if (name.length > NAME_MAX_LENGTH) {
      errors.push(`name 长度不能超过 ${NAME_MAX_LENGTH}`)
    } else {
      value.name = name
    }
  } else if (!partial) {
    errors.push('name 必填')
  }

  if (has('age')) {
    const age = parseAge(body.age)
    if (!Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) {
      errors.push(`age 必须是 ${AGE_MIN} 到 ${AGE_MAX} 之间的整数`)
    } else {
      value.age = age
    }
  } else if (!partial) {
    errors.push('age 必填')
  }

  if (has('city')) {
    const city = trimIfString(body.city)
    if (typeof city !== 'string' || city.length === 0) {
      errors.push('city 必须是非空字符串')
    } else if (city.length > NAME_MAX_LENGTH) {
      errors.push(`city 长度不能超过 ${NAME_MAX_LENGTH}`)
    } else {
      value.city = city
    }
  }

  if (has('phone')) {
    const phone = trimIfString(body.phone)
    if (typeof phone !== 'string' || phone.length === 0) {
      errors.push('phone 必须是非空字符串')
    } else if (phone.length > 30) {
      errors.push('phone 长度不能超过 30')
    } else {
      value.phone = phone
    }
  }

  if (has('email')) {
    const email = trimIfString(body.email)
    if (typeof email !== 'string') {
      errors.push('email 必须是字符串')
    } else if (email.length === 0) {
      // email 选填：留空时新增不写入该字段、编辑时清空原邮箱
      value.email = ''
    } else if (!EMAIL_REG.test(email)) {
      errors.push('email 格式不正确')
    } else {
      // 统一小写归一化，配合唯一索引实现不区分大小写的唯一性
      value.email = email.toLowerCase()
    }
  }

  // 修改时至少要有一个有效字段
  if (partial && errors.length === 0 && Object.keys(value).length === 0) {
    errors.push('至少提供一个要修改的字段：name、age、city、phone、email')
  }

  return errors.length > 0 ? { errors } : { value }
}

// 请求体必须是普通对象
function isPlainObject (body) {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
}

// 字符串类型的筛选条件及其最大长度
const STRING_FILTERS = { name: NAME_MAX_LENGTH, city: NAME_MAX_LENGTH, phone: 30, email: 100 }

// 支持排序的字段及其白名单
const SORT_FIELDS = ['name', 'age', 'city', 'phone', 'email', 'createdAt']
const SORT_ORDERS = ['asc', 'desc', 'ascend', 'descend']

// 校验分页、筛选和排序参数，参数来自请求体
// 筛选条件为空（不传、null、空字符串）时表示不按该条件筛选
// sortField/sortOrder 必须成对出现；order 兼容 antd 的 ascend/descend 写法
// 校验通过返回 { value: { page, pageSize, filters, sort } }，filters 只包含实际生效的条件；否则返回 { errors }
function validateListQuery (body) {
  const page = body.page === undefined ? 1 : Number(body.page)
  const pageSize = body.pageSize === undefined ? PAGE_SIZE_DEFAULT : Number(body.pageSize)
  const errors = []
  if (!Number.isInteger(page) || page < 1) {
    errors.push('page 必须是大于等于 1 的整数')
  }
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    errors.push('pageSize 必须是大于等于 1 的整数')
  } else if (pageSize > PAGE_SIZE_MAX) {
    errors.push(`pageSize 不能超过 ${PAGE_SIZE_MAX}`)
  }

  const filters = {}

  // 姓名、城市、电话、邮箱：字符串
  Object.keys(STRING_FILTERS).forEach((key) => {
    if (body[key] === undefined || body[key] === null) return
    const trimmed = trimIfString(body[key])
    if (typeof trimmed !== 'string') {
      errors.push(`${key} 必须是字符串`)
    } else if (trimmed.length > STRING_FILTERS[key]) {
      errors.push(`${key} 长度不能超过 ${STRING_FILTERS[key]}`)
    } else if (trimmed.length > 0) {
      filters[key] = trimmed
    }
  })

  // 年龄：整数，也接受数字字符串
  if (body.age !== undefined && body.age !== null && body.age !== '') {
    const age = parseAge(body.age)
    if (!Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) {
      errors.push(`age 必须是 ${AGE_MIN} 到 ${AGE_MAX} 之间的整数`)
    } else {
      filters.age = age
    }
  }

  // 排序：sortField 与 sortOrder 必须同时提供
  let sort = null
  const hasSortField = body.sortField !== undefined && body.sortField !== null && body.sortField !== ''
  const hasSortOrder = body.sortOrder !== undefined && body.sortOrder !== null && body.sortOrder !== ''
  if (hasSortField || hasSortOrder) {
    if (!hasSortField || !hasSortOrder) {
      errors.push('sortField 与 sortOrder 必须同时提供')
    } else if (!SORT_FIELDS.includes(body.sortField)) {
      errors.push(`sortField 只支持 ${SORT_FIELDS.join('、')}`)
    } else if (!SORT_ORDERS.includes(body.sortOrder)) {
      errors.push('sortOrder 只支持 asc、desc')
    } else {
      sort = {
        field: body.sortField,
        order: body.sortOrder === 'desc' || body.sortOrder === 'descend' ? -1 : 1
      }
    }
  }

  return errors.length > 0 ? { errors } : { value: { page, pageSize, filters, sort } }
}

// 从请求体中取出并校验 id
// 校验通过返回 { id }，否则返回 { errors }
function validateId (body) {
  if (body.id === undefined || body.id === null || body.id === '') {
    return { errors: ['id 必填'] }
  }
  if (!userDao.isValidId(body.id)) {
    return { errors: ['id 必须是 24 位十六进制字符串'] }
  }
  return { id: body.id }
}

// 从请求体中取出并校验待删除的 id 列表
// 兼容单个删除（{ id }）和批量删除（{ ids: [...] }）两种写法
// 校验通过返回 { ids }，否则返回 { errors }
function validateIds (body) {
  let ids = []
  if (body.id !== undefined && body.id !== null && body.id !== '') {
    ids = [body.id]
  } else if (Array.isArray(body.ids)) {
    ids = body.ids
  } else {
    return { errors: ['id 或 ids 必填'] }
  }
  if (ids.length === 0) {
    return { errors: ['ids 不能为空'] }
  }
  if (ids.some((id) => !userDao.isValidId(id))) {
    return { errors: ['id 必须是 24 位十六进制字符串'] }
  }
  return { ids }
}

// 取出请求体，并确认它是 JSON 对象
function readJsonBody (req, res) {
  const body = req.body
  if (!isPlainObject(body)) {
    rejectValidation(res, ['请求体必须是 JSON 对象'])
    return null
  }
  return body
}

// ---------------------------------------------------------------------------
// 统一响应
// ---------------------------------------------------------------------------

function success (res, data, status = 200) {
  res.status(status).json({
    code: status,
    message: 'success',
    data
  })
}

// 参数校验失败：400，并带上所有错误原因
function rejectValidation (res, errors) {
  res.status(400).json({
    code: 400,
    message: '参数校验失败',
    errors
  })
}

// ---------------------------------------------------------------------------
// 接口
// ---------------------------------------------------------------------------

/* GET users listing. */
router.get('/', (req, res, next) => {
  res.send('respond with a resource');
});

router.get('/setData', (req, res, next) => {
  mongodb.insertUserInfo().then(() => {
    res.send('操作成功');
  }).catch((e) => {
    console.log(e);
    res.send(e);
  })
});

/**
 * 分页查询用户列表，支持组合筛选与排序
 * POST /users/list
 * 请求体：{ page, pageSize, name, age, city, phone, email, sortField, sortOrder }，均可选
 * page 默认 1，pageSize 默认 10
 * 筛选条件不传或为空时表示不按该条件筛选；多个条件同时传时取交集（必须全部满足）
 * name、phone、email 为包含匹配，age、city 为完全匹配
 * sortField/sortOrder 必须成对出现，sortField 支持 name、age、city、phone、email、createdAt，
 * sortOrder 支持 asc/desc（兼容 antd 的 ascend/descend）；不传时默认按插入顺序排列
 */
router.post('/list', async (req, res) => {
  const body = readJsonBody(req, res)
  if (!body) return

  const { errors, value } = validateListQuery(body)
  if (errors) return rejectValidation(res, errors)

  const data = await userDao.listUsers(value)
  success(res, data)
})

/**
 * 查询单个用户
 * POST /users/get
 * 请求体：{ id }
 */
router.post('/get', async (req, res) => {
  const body = readJsonBody(req, res)
  if (!body) return

  const { errors, id } = validateId(body)
  if (errors) return rejectValidation(res, errors)

  const user = await userDao.getUserById(id)
  // 404 表示 id 格式正确但数据不存在
  if (!user) throw createError(404, '用户不存在')

  success(res, user)
})

/**
 * 新增用户
 * POST /users/add
 * 请求体：{ name, age, city, phone, email }，其中 name、age 必填，email 选填
 * email 留空时不写入该字段；非空时全库唯一（不区分大小写），重复时返回 409
 */
router.post('/add', async (req, res) => {
  const body = readJsonBody(req, res)
  if (!body) return

  const { errors, value } = validateUser(body)
  if (errors) return rejectValidation(res, errors)

  const user = await userDao.addUser(value)
  // 201 表示已创建资源
  success(res, user, 201)
})

/**
 * 修改用户
 * POST /users/update
 * 请求体：{ id, name, age, city, phone, email }，id 必填，其余字段至少提供一个
 * email 选填：非空时需满足全库唯一（重复返回 409）；传空字符串表示清空原邮箱
 */
router.post('/update', async (req, res) => {
  const body = readJsonBody(req, res)
  if (!body) return

  // id 的问题和字段的问题一起返回，方便调用方一次改完
  const idResult = validateId(body)
  const fieldResult = validateUser(body, { partial: true })
  const errors = [...(idResult.errors || []), ...(fieldResult.errors || [])]
  if (errors.length > 0) return rejectValidation(res, errors)

  const user = await userDao.updateUserById(idResult.id, fieldResult.value)
  if (!user) throw createError(404, '用户不存在')

  success(res, user)
})

/**
 * 删除用户
 * POST /users/delete
 * 请求体：{ id } 单个删除，或 { ids: [...] } 批量删除
 */
router.post('/delete', async (req, res) => {
  const body = readJsonBody(req, res)
  if (!body) return

  const { errors, ids } = validateIds(body)
  if (errors) return rejectValidation(res, errors)

  // 单个删除保留“id 存在性”校验语义，返回 404
  if (ids.length === 1) {
    const deleted = await userDao.deleteUserById(ids[0])
    if (!deleted) throw createError(404, '用户不存在')
    success(res, { id: ids[0] })
    return
  }

  // 批量删除返回实际删除数量，不存在的不算失败
  const deleted = await userDao.deleteUsersByIds(ids)
  success(res, { ids, deleted })
})

// ---------------------------------------------------------------------------
// 统一错误处理
// Express 5 会把 async 处理函数里抛出的错误自动转到这里
// ---------------------------------------------------------------------------

router.use((err, req, res, next) => {
  const status = err.status || 500
  // 只对业务错误（4xx）返回具体原因，服务器内部错误只记录日志，不向调用方暴露细节
  if (status >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, err)
  }
  res.status(status).json({
    code: status,
    message: status >= 500 ? '服务器内部错误' : err.message
  })
})

module.exports = router;
