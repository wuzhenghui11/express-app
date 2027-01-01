const { ObjectId } = require('mongodb')

const { connect } = require('./connectMongodb')

// 操作的是 nodeapp 库的 users 集合
const COLLECTION_NAME = 'users'

// 判断是否为合法的 ObjectId 字符串（必须是 24 位十六进制）
function isValidId (id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id)
}

// 把数据库文档转成接口返回的结构，_id 转成字符串
function toUser (doc) {
  if (!doc) return null
  return {
    id: String(doc._id),
    name: doc.name,
    age: doc.age,
    city: doc.city,
    email: doc.email,
    phone: doc.phone
  }
}

// 复用全局唯一的数据库连接
async function getUsersCollection () {
  const db = await connect()
  const coll = db.collection(COLLECTION_NAME)
  // 确保唯一索引存在（sparse：没有 email 的存量数据不参与唯一性比较）
  // 只在进程内创建一次，重复调用是安全的
  await ensureIndexes(coll)
  return coll
}

let indexesReady = null

function ensureIndexes (coll) {
  if (!indexesReady) {
    indexesReady = coll.createIndex(
      { email: 1 },
      { unique: true, sparse: true, name: 'email_unique_sparse' }
    ).catch((e) => {
      // 失败后允许下次重试
      indexesReady = null
      throw e
    })
  }
  return indexesReady
}

// 把 MongoDB 的重复键错误（email 已存在）转成带状态码的业务错误
function toBusinessError (e, message) {
  if (e && e.code === 11000) {
    const err = new Error(message)
    err.status = 409
    return err
  }
  return e
}

// 新增用户，data 为校验后的字段，返回新创建的用户
async function addUser (data) {
  const coll = await getUsersCollection()
  const now = new Date()
  let result
  try {
    // email 选填：留空时不写入字段，不占用唯一索引
    const { email, ...rest } = data
    const doc = { ...rest }
    if (email) {
      // 先查一次给调用方友好的提示；并发场景由唯一索引兜底
      const exists = await coll.findOne({ email })
      if (exists) {
        const err = new Error('email 已存在')
        err.status = 409
        throw err
      }
      doc.email = email
    }
    result = await coll.insertOne({
      ...doc,
      createdAt: now,
      updatedAt: now
    })
  } catch (e) {
    throw toBusinessError(e, 'email 已存在')
  }
  return toUser({ _id: result.insertedId, ...data })
}

// 按 id 查询单个用户，查不到返回 null
async function getUserById (id) {
  const coll = await getUsersCollection()
  const doc = await coll.findOne({ _id: new ObjectId(id) })
  return toUser(doc)
}

// 按 id 修改用户，data 为校验后的字段，返回修改后的用户；查不到返回 null
async function updateUserById (id, data) {
  const coll = await getUsersCollection()
  // email 传空字符串表示清空原邮箱：$unset 移除字段，
  // 避免把 ''/null 写入文档后在唯一索引上互相冲突
  const { email, ...rest } = data
  const update = { $set: { ...rest, updatedAt: new Date() } }
  if (email) {
    update.$set.email = email
  } else if (email === '') {
    update.$unset = { email: '' }
  }
  let doc
  try {
    doc = await coll.findOneAndUpdate(
      { _id: new ObjectId(id) },
      update,
      // 返回修改后的文档，而不是修改前的
      { returnDocument: 'after' }
    )
  } catch (e) {
    throw toBusinessError(e, 'email 已存在')
  }
  return toUser(doc)
}

// 按 id 删除用户，返回是否删除成功
async function deleteUserById (id) {
  const coll = await getUsersCollection()
  const result = await coll.deleteOne({ _id: new ObjectId(id) })
  return result.deletedCount > 0
}

// 批量删除用户，返回实际删除的数量
async function deleteUsersByIds (ids) {
  const coll = await getUsersCollection()
  const result = await coll.deleteMany({ _id: { $in: ids.map((id) => new ObjectId(id)) } })
  return result.deletedCount
}

// 把用户输入的关键字转成“包含匹配”的查询条件（不区分大小写）
function containsRegex (keyword) {
  // 先转义正则里的特殊字符，避免用户输入被当成正则表达式执行
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return { $regex: escaped, $options: 'i' }
}

// 根据筛选条件生成 MongoDB 查询语句
// filters 只包含实际生效的条件；为空对象时返回 {}，即不筛选
function buildUserFilter (filters) {
  const filter = {}
  // 完全匹配
  if (filters.city !== undefined) filter.city = filters.city
  if (filters.age !== undefined) filter.age = filters.age
  // 包含匹配
  if (filters.name !== undefined) filter.name = containsRegex(filters.name)
  if (filters.phone !== undefined) filter.phone = containsRegex(filters.phone)
  if (filters.email !== undefined) filter.email = containsRegex(filters.email)
  return filter
}

// 分页查询用户列表，默认按插入顺序（_id 从小到大）排列
// filters 为筛选条件，为空对象时返回全部用户
// sort 为排序条件 { field, order }，order 为 1（升序）或 -1（降序），未指定时按 _id 排序
async function listUsers ({ page, pageSize, filters = {}, sort = null }) {
  const coll = await getUsersCollection()
  // 总数和列表必须使用同一个筛选条件，否则 total 会是全部用户数，和 list 对不上
  const filter = buildUserFilter(filters)
  const total = await coll.countDocuments(filter)
  // 指定排序字段时补充 _id 作为稳定的次级排序，避免同字段值顺序抖动
  const sortSpec = sort
    ? { [sort.field]: sort.order, _id: 1 }
    : { _id: 1 }
  const list = await coll
    .find(filter)
    .sort(sortSpec)
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .toArray()
  return {
    list: list.map(toUser),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    // 本次查询实际生效的筛选条件，空对象表示没有筛选
    filters
  }
}

module.exports = {
  isValidId,
  addUser,
  getUserById,
  updateUserById,
  deleteUserById,
  deleteUsersByIds,
  listUsers
}
