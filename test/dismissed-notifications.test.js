"use strict";

const D = require("../src/shared/dismissed-notifications");

const notif = (id, type = "t" + id) => ({ id, type, title: "Notice " + id });
const ids = (store) => store.list().map((e) => e.notif.id);

test("lists the newest dismissal first, with when it happened", () => {
  const store = D.create();
  store.add(notif(1), 100);
  store.add(notif(2), 200);
  expect(ids(store)).toEqual([2, 1]);
  expect(store.list().map((e) => e.at)).toEqual([200, 100]);
  expect(store.size()).toBe(2);
});

test("keeps the latest 50", () => {
  const store = D.create();
  for (let i = 1; i <= 53; i++) store.add(notif(i), i);
  expect(store.size()).toBe(50);
  expect(ids(store)[0]).toBe(53);
  expect(store.find(3)).toBeUndefined();
  expect(store.find(4)).toBeDefined();
});

test("find and take hand back the original object, button and all", () => {
  const store = D.create();
  const onClick = jest.fn();
  const original = { ...notif(1), action: { label: "Open ticket", onClick } };
  store.add(original, 1);
  expect(store.find(1)).toBe(original);
  expect(store.size()).toBe(1);
  expect(store.take(1)).toBe(original);
  expect(store.size()).toBe(0);
  expect(store.take(1)).toBeUndefined();
  original.action.onClick();
  expect(onClick).toHaveBeenCalled();
});

test("dropType removes every entry of one type, clear removes all", () => {
  const store = D.create();
  store.add(notif(1, "update"), 1);
  store.add(notif(2, "plugin:reply"), 2);
  store.add(notif(3, "update"), 3);
  store.dropType("update");
  expect(ids(store)).toEqual([2]);
  store.clear();
  expect(store.size()).toBe(0);
});
