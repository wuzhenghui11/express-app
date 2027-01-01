const mongoose = require('mongoose');

// 与 api/users.js 中保持一致的邮箱格式规则
const EMAIL_REG = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// 1.定义Schema
const userSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 50 },
  age: { type: Number, min: 0, max: 150 },
  city: { type: String, trim: true, maxlength: 50 },
  phone: { type: String, trim: true, maxlength: 30 },
  email: {
    type: String,
    // email 选填：存量与新增数据都可以没有该字段，不在模型层强制必填；
    // 格式与唯一性校验在 api/users.js 的 validateUser 中完成，留空时不写入文档
    required: false,
    trim: true,
    lowercase: true,
    maxlength: 100,
    match: EMAIL_REG,
    // unique + sparse：有 email 的记录之间不允许重复，
    // 没有 email 的存量记录不参与唯一性比较
    unique: true,
    sparse: true
  }
});

// 2.编译模型 User模型，对应users集合
// 由 Schema 编译出来，用来做增删改查，对应集合。模型名大写单数，Mongo 自动生成小写复数集合名。`User`模型 → 对应集合 `users`
const User = mongoose.model('User', userSchema);

module.exports = User;
