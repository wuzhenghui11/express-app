const { MongoClient, ObjectId } = require('mongodb')

const mongoose = require('mongoose');
const User = require('./userModel');

const URL = 'mongodb://127.0.0.1:27017'
// 业务数据所在的数据库名（不要用 admin，那是 MongoDB 的系统库，图形界面工具通常不显示）
const DB_NAME = 'nodeapp'
const client = new MongoClient(URL)

// 全局只维护这一个连接，重复调用是安全的（驱动内部会判断已连接则直接返回）
async function connect () {
  await client.connect()
  return client.db(DB_NAME)
}

// 只在进程退出时关闭
async function close () {
  await client.close()
}


async function start (filter = {city: '武汉'}) {
  try {
    const db = await connect()
    const usersColl = db.collection('users') // 集合相当于表
    const addressColl = db.collection('address')
    
    let zhansan = await usersColl.findOne({ name: '张三' })
    const addressResult = await addressColl.findOne({ userId: zhansan._id })

    let result = await usersColl.find(filter).toArray();
    console.log(addressResult, result);

    const zhangsanItem = result.find((item) => {
      return new ObjectId(item._id).equals(new ObjectId(addressResult.userId))
    })
    console.log(zhangsanItem);
    zhangsanItem.address = addressResult
    return result
  } catch (e) {
    throw new Error(e)
  }
}

async function insert (data) {
  try {
    const db = await connect();
    const usersColl = db.collection('users');
    const doc = {
      name: data.userName,
      age: Number.parseInt(data.age),
      city: data.city,
      email: data.email
    }
    const result = await usersColl.insertOne(doc);
    return result
  } catch (e) {
    console.log(e);
    throw new Error(e)
  }
}

async function insertUserInfo () {
  await mongoose.connect(URL + '/' + DB_NAME)
  // const u1 = await User.create({ name: '就这样', age: 19, city: '武汉', email: '112233@qq.com' })
  // console.log(u1)

  // const list = await User.find({ name: '就这样' });
  const single = await User.findOne({ name: '就这样' });
  
  console.log(single);

  //按_id查询，直接传字符串！Mongoose自动帮你转ObjectId！
  // const one = await User.findById(u1._id);
  //删除
  if (single && single._id) {
    await User.deleteOne({_id: single._id})
  }
  mongoose.disconnect();
}



module.exports = {
  client,
  connect,
  close,
  start,
  insert,
  insertUserInfo
}